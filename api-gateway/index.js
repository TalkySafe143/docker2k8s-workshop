const express = require("express");
const cors = require("cors");
const Redis = require("ioredis");
const { createProxyMiddleware } = require("http-proxy-middleware");

const PORT = process.env.PORT || 3001;
const AUTH_TOKEN = process.env.AUTH_TOKEN || "demo-secret-token-change-me";
const PRODUCTS_URL = process.env.PRODUCTS_URL || "http://products:8080";
const ORDERS_URL = process.env.ORDERS_URL || "http://orders:8000";
const REDIS_URL = process.env.REDIS_URL || "redis://redis:6379";
const CACHE_TTL = parseInt(process.env.CACHE_TTL_SECONDS || "60", 10);
const CORS_ORIGIN = process.env.CORS_ORIGIN || "http://localhost:3000";

const app = express();
const redis = new Redis(REDIS_URL);

app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json());

app.get("/health", async (_req, res) => {
    try {
        await redis.ping();
        res.json({ status: "ok" });
    } catch {
        res.status(503).json({ status: "unhealthy" });
    }
});

function requireAuth(req, res, next) {
    const token = req.headers["x-auth-token"];
    if (token !== AUTH_TOKEN) {
        return res.status(401).json({ error: "no autorizado" });
    }
    next();
}

async function invalidateProductsCache() {
    const keys = await redis.keys("products:*");
    if (keys.length > 0) {
        await redis.del(...keys);
    }
}

async function proxyFetch(targetUrl, options = {}) {
    const response = await fetch(targetUrl, options);
    const body = await response.text();
    return { status: response.status, body };
}

app.get("/api/products", async (_req, res) => {
    const cacheKey = "products:list";
    try {
        const cached = await redis.get(cacheKey);
        if (cached) {
            return res.set("X-Cache", "HIT").type("json").send(cached);
        }
    } catch (err) {
        console.error("redis:", err.message);
    }

    const { status, body } = await proxyFetch(`${PRODUCTS_URL}/products`);
    if (status >= 200 && status < 300) {
        try {
            await redis.setex(cacheKey, CACHE_TTL, body);
        } catch (err) {
            console.error("redis set:", err.message);
        }
    }
    res.set("X-Cache", "MISS").status(status).type("json").send(body);
});

app.get("/api/products/:id", async (req, res) => {
    const cacheKey = `products:${req.params.id}`;
    try {
        const cached = await redis.get(cacheKey);
        if (cached) {
            return res.set("X-Cache", "HIT").type("json").send(cached);
        }
    } catch (err) {
        console.error("redis:", err.message);
    }

    const { status, body } = await proxyFetch(
        `${PRODUCTS_URL}/products/${req.params.id}`,
    );
    if (status >= 200 && status < 300) {
        try {
            await redis.setex(cacheKey, CACHE_TTL, body);
        } catch (err) {
            console.error("redis set:", err.message);
        }
    }
    res.set("X-Cache", "MISS").status(status).type("json").send(body);
});

function fixProxyBody(proxyReq, req) {
    if (!req.body || !Object.keys(req.body).length) return;
    const bodyData = JSON.stringify(req.body);
    proxyReq.setHeader("Content-Type", "application/json");
    proxyReq.setHeader("Content-Length", Buffer.byteLength(bodyData));
    proxyReq.write(bodyData);
}

/** Express strips the mount path; rewrite the remainder to the backend route prefix. */
function rewriteMountedPath(backendPrefix) {
    return (path) => {
        const suffix = path === "/" || path === "" ? "" : path;
        return `${backendPrefix}${suffix}`;
    };
}

const productsMutationsProxy = createProxyMiddleware({
    target: PRODUCTS_URL,
    changeOrigin: true,
    pathRewrite: rewriteMountedPath("/products"),
    on: {
        proxyReq: fixProxyBody,
        proxyRes: async (proxyRes) => {
            if (proxyRes.statusCode >= 200 && proxyRes.statusCode < 300) {
                await invalidateProductsCache();
            }
        },
    },
});

app.use(
    "/api/products",
    (req, res, next) => {
        if (req.method === "GET") return next("route");
        requireAuth(req, res, next);
    },
    productsMutationsProxy,
);

const ordersProxy = createProxyMiddleware({
    target: ORDERS_URL,
    changeOrigin: true,
    pathRewrite: rewriteMountedPath("/orders"),
    on: {
        proxyReq: fixProxyBody,
        proxyRes: async (proxyRes, req) => {
            if (
                req.method === "POST" &&
                proxyRes.statusCode >= 200 &&
                proxyRes.statusCode < 300
            ) {
                await invalidateProductsCache();
            }
        },
    },
});

app.use("/api/orders", requireAuth, ordersProxy);

app.listen(PORT, () => {
    console.log(`api-gateway en puerto ${PORT}`);
});

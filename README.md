# E-commerce Demo — Docker Compose → Kubernetes

Taller de demostración: e-commerce simple con microservicios en Docker Compose.

## Arquitectura

| Servicio | Tecnología | Rol |
|----------|------------|-----|
| `web` | React + Vite | UI con carrito |
| `api-gateway` | Express + Redis | Proxy, auth, caché |
| `products` | Go + Postgres | CRUD productos e inventario |
| `orders` | Python FastAPI + Mongo | Órdenes y eventos |
| `notifications-worker` | Rust + RabbitMQ | Simula notificaciones por email |
| `jmeter` | Apache JMeter | Stress test (perfil `stress`) |

## Requisitos

- Docker Engine 24+
- Docker Compose v2

## Inicio rápido

```bash
cp .env.example .env
docker compose up --build
```

### URLs

| Recurso | URL |
|---------|-----|
| Web UI | http://localhost:3000 |
| API Gateway | http://localhost:3001 |
| RabbitMQ Management | http://localhost:15672 (user/pass: `ecommerce`) |

### Token de autenticación

Por defecto: `demo-secret-token-change-me` (configurable en `.env` como `AUTH_TOKEN`).

Header requerido en rutas protegidas: `X-Auth-Token: <token>`

## Flujo de demostración

1. Abre http://localhost:3000
2. Navega el catálogo y añade productos al carrito
3. Finaliza la compra (requiere token en la barra superior)
4. Verifica que el **stock** del producto bajó en el catálogo
5. En **Órdenes**, marca una orden como completada
6. Revisa logs del worker: `docker compose logs -f notifications-worker`

## Ejemplo con curl

```bash
# Listar productos (público)
curl http://localhost:3001/api/products

# Crear orden
curl -X POST http://localhost:3001/api/orders \
  -H "Content-Type: application/json" \
  -H "X-Auth-Token: demo-secret-token-change-me" \
  -d '{"items":[{"product_id":"11111111-1111-1111-1111-111111111101","quantity":1}]}'

# Completar orden
curl -X PATCH http://localhost:3001/api/orders/<ORDER_ID>/complete \
  -H "X-Auth-Token: demo-secret-token-change-me"
```

## Gestión de inventario

- Al crear una orden, `orders` reserva stock vía `POST /products/{id}/reserve` (decremento atómico en Postgres).
- Si falla la creación, se hace rollback con `release`.
- Completar una orden **no** modifica el stock (ya se descontó al crear).
- El gateway invalida la caché Redis de productos tras un checkout exitoso.

## Stress test con JMeter

Con el stack en marcha:

```bash
chmod +x scripts/run-stress-test.sh
./scripts/run-stress-test.sh
```

O manualmente:

```bash
docker compose --profile stress run --rm jmeter
xdg-open jmeter/results/html-report/index.html
```

Bajo carga concurrente es normal recibir respuestas **409** cuando el stock se agota.

## Troubleshooting

```bash
docker compose ps
docker compose logs -f api-gateway
docker compose logs -f orders
docker compose logs -f products
docker compose logs -f notifications-worker
```


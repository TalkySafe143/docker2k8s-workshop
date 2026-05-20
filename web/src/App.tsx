import { useCallback, useEffect, useState } from "react";
import {
  completeOrder,
  createOrder,
  fetchOrders,
  fetchProducts,
  getToken,
  Order,
  Product,
  setToken,
} from "./api";
import {
  addToCart,
  cartTotal,
  CartLine,
  clearCart,
  loadCart,
  updateQuantity,
} from "./cart";

type View = "catalog" | "cart" | "orders";

export default function App() {
  const [view, setView] = useState<View>("catalog");
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>(loadCart());
  const [orders, setOrders] = useState<Order[]>([]);
  const [token, setTokenState] = useState(getToken());
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const loadProducts = useCallback(async () => {
    const data = await fetchProducts();
    setProducts(data);
  }, []);

  const loadOrdersList = useCallback(async () => {
    const data = await fetchOrders();
    setOrders(data);
  }, []);

  useEffect(() => {
    loadProducts().catch((e) => setError(e.message));
  }, [loadProducts]);

  useEffect(() => {
    if (view === "orders") {
      loadOrdersList().catch((e) => setError(e.message));
    }
  }, [view, loadOrdersList]);

  const handleAdd = (p: Product) => {
    if (p.stock < 1) {
      setError("Sin stock disponible");
      return;
    }
    const updated = addToCart({
      product_id: p.id,
      name: p.name,
      price: p.price,
    });
    setCart(updated);
    setMessage(`${p.name} añadido al carrito`);
    setError("");
  };

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    setLoading(true);
    setError("");
    try {
      await createOrder(
        cart.map((c) => ({ product_id: c.product_id, quantity: c.quantity }))
      );
      clearCart();
      setCart([]);
      setMessage("Orden creada correctamente");
      await loadProducts();
      setView("orders");
      await loadOrdersList();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error en checkout");
      await loadProducts();
    } finally {
      setLoading(false);
    }
  };

  const handleComplete = async (id: string) => {
    try {
      await completeOrder(id);
      setMessage("Orden marcada como completada");
      await loadOrdersList();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
    }
  };

  return (
    <>
      <header>
        <h1>E-commerce Demo</h1>
        <nav>
          <button
            className={view === "catalog" ? "active" : ""}
            onClick={() => setView("catalog")}
          >
            Catálogo
          </button>
          <button
            className={view === "cart" ? "active" : ""}
            onClick={() => setView("cart")}
          >
            Carrito ({cart.length})
          </button>
          <button
            className={view === "orders" ? "active" : ""}
            onClick={() => setView("orders")}
          >
            Órdenes
          </button>
        </nav>
      </header>

      <main>
        <div className="token-bar">
          <label>X-Auth-Token:</label>
          <input
            value={token}
            onChange={(e) => setTokenState(e.target.value)}
            onBlur={() => setToken(token)}
          />
        </div>

        {error && <div className="error">{error}</div>}
        {message && <div className="success">{message}</div>}

        {view === "catalog" && (
          <section>
            <h2>Catálogo</h2>
            <div className="grid">
              {products.map((p) => (
                <div key={p.id} className="card">
                  <h3>{p.name}</h3>
                  <p>{p.description}</p>
                  <p className="price">${p.price.toFixed(2)}</p>
                  <p className="stock">Stock: {p.stock}</p>
                  <button
                    className="primary"
                    disabled={p.stock < 1}
                    onClick={() => handleAdd(p)}
                  >
                    Añadir al carrito
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {view === "cart" && (
          <section>
            <h2>Carrito</h2>
            {cart.length === 0 ? (
              <p>El carrito está vacío.</p>
            ) : (
              <>
                {cart.map((line) => (
                  <div key={line.product_id} className="cart-item">
                    <span>
                      {line.name} — ${line.price.toFixed(2)} x{" "}
                      <input
                        type="number"
                        min={1}
                        value={line.quantity}
                        style={{ width: 60 }}
                        onChange={(e) => {
                          const qty = parseInt(e.target.value, 10) || 0;
                          const updated = updateQuantity(line.product_id, qty);
                          setCart(updated);
                        }}
                      />
                    </span>
                    <strong>
                      ${(line.price * line.quantity).toFixed(2)}
                    </strong>
                  </div>
                ))}
                <p>
                  <strong>Total: ${cartTotal(cart).toFixed(2)}</strong>
                </p>
                <button
                  className="primary"
                  disabled={loading}
                  onClick={handleCheckout}
                >
                  {loading ? "Procesando..." : "Finalizar compra"}
                </button>
              </>
            )}
          </section>
        )}

        {view === "orders" && (
          <section>
            <h2>Órdenes</h2>
            {orders.length === 0 ? (
              <p>No hay órdenes.</p>
            ) : (
              orders.map((o) => (
                <div key={o.id} className="card" style={{ marginBottom: "1rem" }}>
                  <h3>Orden {o.id.slice(0, 8)}...</h3>
                  <p>
                    Estado: <strong>{o.status}</strong> — Total: $
                    {o.total.toFixed(2)}
                  </p>
                  <ul>
                    {o.items.map((i) => (
                      <li key={i.product_id}>
                        {i.name} x{i.quantity} @ ${i.unit_price}
                      </li>
                    ))}
                  </ul>
                  {o.status === "pending" && (
                    <button
                      className="primary"
                      onClick={() => handleComplete(o.id)}
                    >
                      Marcar completada
                    </button>
                  )}
                </div>
              ))
            )}
          </section>
        )}
      </main>
    </>
  );
}

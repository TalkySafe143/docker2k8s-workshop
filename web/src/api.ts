const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  stock: number;
}

export interface OrderItem {
  product_id: string;
  quantity: number;
  unit_price: number;
  name: string;
}

export interface Order {
  id: string;
  items: OrderItem[];
  total: number;
  status: string;
  created_at: string;
}

export function getToken(): string {
  return sessionStorage.getItem("authToken") || "demo-secret-token-change-me";
}

export function setToken(token: string) {
  sessionStorage.setItem("authToken", token);
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  auth = false
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (auth) {
    headers["X-Auth-Token"] = getToken();
  }
  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    const detail = err.detail;
    const message =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((d: { msg?: string }) => d.msg).join(", ")
          : err.error || `Error ${res.status}`;
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const fetchProducts = () => request<Product[]>("/api/products");
export const fetchOrders = () => request<Order[]>("/api/orders", {}, true);
export const createOrder = (items: { product_id: string; quantity: number }[]) =>
  request<Order>(
    "/api/orders",
    { method: "POST", body: JSON.stringify({ items }) },
    true
  );
export const completeOrder = (id: string) =>
  request<Order>(`/api/orders/${id}/complete`, { method: "PATCH" }, true);

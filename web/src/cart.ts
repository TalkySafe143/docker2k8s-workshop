export interface CartLine {
  product_id: string;
  name: string;
  price: number;
  quantity: number;
}

const CART_KEY = "ecommerce_cart";

export function loadCart(): CartLine[] {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveCart(cart: CartLine[]) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
}

export function addToCart(line: Omit<CartLine, "quantity">, qty = 1) {
  const cart = loadCart();
  const existing = cart.find((c) => c.product_id === line.product_id);
  if (existing) {
    existing.quantity += qty;
  } else {
    cart.push({ ...line, quantity: qty });
  }
  saveCart(cart);
  return cart;
}

export function updateQuantity(productId: string, quantity: number) {
  let cart = loadCart();
  if (quantity <= 0) {
    cart = cart.filter((c) => c.product_id !== productId);
  } else {
    cart = cart.map((c) =>
      c.product_id === productId ? { ...c, quantity } : c
    );
  }
  saveCart(cart);
  return cart;
}

export function clearCart() {
  localStorage.removeItem(CART_KEY);
}

export function cartTotal(cart: CartLine[]) {
  return cart.reduce((sum, l) => sum + l.price * l.quantity, 0);
}

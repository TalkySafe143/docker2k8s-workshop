import os
import json
import uuid
from datetime import datetime, timezone
from typing import List, Optional

import httpx
import aio_pika
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field

app = FastAPI(title="Orders Service")

MONGODB_URL = os.getenv("MONGODB_URL", "mongodb://ecommerce:ecommerce@mongo:27017/orders?authSource=admin")
PRODUCTS_URL = os.getenv("PRODUCTS_URL", "http://products:8080")
RABBITMQ_URL = os.getenv(
    "RABBITMQ_URL", "amqp://ecommerce:ecommerce@rabbitmq:5672/ecommerce"
)
EXCHANGE_NAME = "orders.events"

mongo_client: Optional[AsyncIOMotorClient] = None
db = None
rabbit_connection = None
rabbit_channel = None


class OrderItemIn(BaseModel):
    product_id: str
    quantity: int = Field(gt=0)


class OrderItem(BaseModel):
    product_id: str
    quantity: int
    unit_price: float
    name: str


class CreateOrderRequest(BaseModel):
    items: List[OrderItemIn]


class Order(BaseModel):
    id: str
    items: List[OrderItem]
    total: float
    status: str
    created_at: str

@app.exception_handler(404)
async def not_found_exception_handler(request, exc):
    # Print the requested URL to your terminal
    print(f"404 Error: Requested URL was {request.url}")
    
    # Return a custom JSON response
    return JSONResponse(
        status_code=404,
        content={"detail": "Sorry, the page you looking for doesn't exist.", "path": str(request.url)},
    )

@app.on_event("startup")
async def startup():
    global mongo_client, db, rabbit_connection, rabbit_channel
    mongo_client = AsyncIOMotorClient(MONGODB_URL)
    db = mongo_client.get_default_database()
    rabbit_connection = await aio_pika.connect_robust(RABBITMQ_URL)
    rabbit_channel = await rabbit_connection.channel()
    exchange = await rabbit_channel.declare_exchange(EXCHANGE_NAME, aio_pika.ExchangeType.TOPIC, durable=True)
    app.state.exchange = exchange


@app.on_event("shutdown")
async def shutdown():
    if rabbit_connection:
        await rabbit_connection.close()
    if mongo_client:
        mongo_client.close()


@app.get("/health")
async def health():
    await db.command("ping")
    return {"status": "ok"}


async def get_product(client: httpx.AsyncClient, product_id: str) -> dict:
    resp = await client.get(f"{PRODUCTS_URL}/products/{product_id}")
    if resp.status_code == 404:
        raise HTTPException(status_code=400, detail=f"producto {product_id} no existe")
    resp.raise_for_status()
    return resp.json()


async def reserve_stock(client: httpx.AsyncClient, product_id: str, quantity: int):
    resp = await client.post(
        f"{PRODUCTS_URL}/products/{product_id}/reserve",
        json={"quantity": quantity},
    )
    if resp.status_code == 409:
        raise HTTPException(status_code=409, detail=f"stock insuficiente para {product_id}")
    resp.raise_for_status()


async def release_stock(client: httpx.AsyncClient, product_id: str, quantity: int):
    resp = await client.post(
        f"{PRODUCTS_URL}/products/{product_id}/release",
        json={"quantity": quantity},
    )
    resp.raise_for_status()


async def publish_event(routing_key: str, payload: dict):
    exchange = app.state.exchange
    body = json.dumps(payload).encode()
    await exchange.publish(
        aio_pika.Message(body=body, content_type="application/json"),
        routing_key=routing_key,
    )


def serialize_order(doc: dict) -> Order:
    return Order(
        id=doc["id"],
        items=[OrderItem(**i) for i in doc["items"]],
        total=doc["total"],
        status=doc["status"],
        created_at=doc["created_at"],
    )


@app.get("/orders", response_model=List[Order])
async def list_orders():
    orders = []
    async for doc in db.orders.find().sort("created_at", -1):
        orders.append(serialize_order(doc))
    return orders


@app.get("/orders/{order_id}", response_model=Order)
async def get_order(order_id: str):
    doc = await db.orders.find_one({"id": order_id})
    if not doc:
        raise HTTPException(status_code=404, detail="orden no encontrada")
    return serialize_order(doc)


@app.post("/orders", response_model=Order, status_code=201)
async def create_order(body: CreateOrderRequest):
    if not body.items:
        raise HTTPException(status_code=400, detail="la orden debe tener items")

    reserved: List[tuple[str, int]] = []
    order_items: List[OrderItem] = []
    total = 0.0

    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            for item in body.items:
                product = await get_product(client, item.product_id)
                if product["stock"] < item.quantity:
                    raise HTTPException(
                        status_code=409,
                        detail=f"stock insuficiente para {item.product_id}",
                    )
                await reserve_stock(client, item.product_id, item.quantity)
                reserved.append((item.product_id, item.quantity))
                line_total = product["price"] * item.quantity
                total += line_total
                order_items.append(
                    OrderItem(
                        product_id=item.product_id,
                        quantity=item.quantity,
                        unit_price=product["price"],
                        name=product["name"],
                    )
                )
        except HTTPException:
            await _rollback(client, reserved)
            raise
        except Exception as exc:
            await _rollback(client, reserved)
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    order_id = str(uuid.uuid4())
    created_at = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": order_id,
        "items": [i.model_dump() for i in order_items],
        "total": round(total, 2),
        "status": "pending",
        "created_at": created_at,
    }

    try:
        await db.orders.insert_one(doc)
    except Exception as exc:
        async with httpx.AsyncClient(timeout=10.0) as client:
            await _rollback(client, reserved)
        raise HTTPException(status_code=503, detail="error al guardar orden") from exc

    event_payload = {
        "event": "order.created",
        "order_id": order_id,
        "total": doc["total"],
        "items": [{"product_id": i.product_id, "quantity": i.quantity} for i in order_items],
        "timestamp": created_at,
    }
    try:
        await publish_event("order.created", event_payload)
    except Exception as exc:
        await db.orders.delete_one({"id": order_id})
        async with httpx.AsyncClient(timeout=10.0) as client:
            await _rollback(client, reserved)
        raise HTTPException(status_code=503, detail="error al publicar evento") from exc

    return serialize_order(doc)


async def _rollback(client: httpx.AsyncClient, reserved: List[tuple[str, int]]):
    for product_id, quantity in reversed(reserved):
        try:
            await release_stock(client, product_id, quantity)
        except Exception:
            pass


@app.patch("/orders/{order_id}/complete", response_model=Order)
async def complete_order(order_id: str):
    doc = await db.orders.find_one({"id": order_id})
    if not doc:
        raise HTTPException(status_code=404, detail="orden no encontrada")
    if doc["status"] == "completed":
        return serialize_order(doc)

    await db.orders.update_one({"id": order_id}, {"$set": {"status": "completed"}})
    doc["status"] = "completed"

    event_payload = {
        "event": "order.completed",
        "order_id": order_id,
        "total": doc["total"],
        "items": [{"product_id": i["product_id"], "quantity": i["quantity"]} for i in doc["items"]],
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    try:
        await publish_event("order.completed", event_payload)
    except Exception as exc:
        await db.orders.update_one({"id": order_id}, {"$set": {"status": "pending"}})
        raise HTTPException(status_code=503, detail="error al publicar evento") from exc

    return serialize_order(doc)

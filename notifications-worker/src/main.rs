use std::time::Duration;

use futures_lite::stream::StreamExt;
use lapin::{
    options::{
        BasicAckOptions, BasicConsumeOptions, ExchangeDeclareOptions, QueueBindOptions,
        QueueDeclareOptions,
    },
    types::FieldTable,
    Connection, ConnectionProperties,
};
use serde::Deserialize;
use tracing::{error, info};

#[derive(Debug, Deserialize)]
struct OrderEvent {
    event: String,
    order_id: String,
    total: f64,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let rabbit_url = std::env::var("RABBITMQ_URL")
        .unwrap_or_else(|_| "amqp://ecommerce:ecommerce@rabbitmq:5672/ecommerce".into());

    loop {
        match run_consumer(&rabbit_url).await {
            Ok(()) => info!("consumidor finalizado"),
            Err(err) => error!("error en consumidor: {err}; reintentando en 5s"),
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

async fn run_consumer(rabbit_url: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let conn = Connection::connect(rabbit_url, ConnectionProperties::default()).await?;
    let channel = conn.create_channel().await?;

    let exchange = "orders.events";
    channel
        .exchange_declare(
            exchange,
            lapin::ExchangeKind::Topic,
            ExchangeDeclareOptions {
                durable: true,
                ..Default::default()
            },
            FieldTable::default(),
        )
        .await?;

    let queue = channel
        .queue_declare(
            "notifications",
            QueueDeclareOptions {
                durable: true,
                ..Default::default()
            },
            FieldTable::default(),
        )
        .await?;

    for key in ["order.created", "order.completed"] {
        channel
            .queue_bind(
                queue.name().as_str(),
                exchange,
                key,
                QueueBindOptions::default(),
                FieldTable::default(),
            )
            .await?;
    }

    info!("escuchando cola notifications en exchange {exchange}");

    let mut consumer = channel
        .basic_consume(
            queue.name().as_str(),
            "notifications-worker",
            BasicConsumeOptions::default(),
            FieldTable::default(),
        )
        .await?;

    while let Some(delivery) = consumer.next().await {
        let delivery = delivery?;
        let payload = String::from_utf8_lossy(&delivery.data);

        match serde_json::from_str::<OrderEvent>(&payload) {
            Ok(event) => {
                info!(
                    "[EMAIL] Orden {} - evento {} - total {:.2}",
                    event.order_id, event.event, event.total
                );
            }
            Err(err) => {
                error!("mensaje inválido: {err} | payload: {payload}");
            }
        }

        delivery.ack(BasicAckOptions::default()).await?;
    }

    Ok(())
}

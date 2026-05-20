#!/usr/bin/env sh
set -e

cd "$(dirname "$0")/.."

echo "Comprobando que api-gateway esté healthy..."
docker compose ps api-gateway | grep -q healthy || {
  echo "Levanta el stack primero: docker compose up -d --build"
  exit 1
}

rm -rf jmeter/results/*
mkdir -p jmeter/results

echo "Ejecutando stress test JMeter..."
docker compose --profile stress run --rm jmeter

echo ""
echo "Informe HTML: jmeter/results/html-report/index.html"
echo "Resultados:   jmeter/results/result.jtl"

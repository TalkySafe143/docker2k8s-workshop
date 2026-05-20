FROM golang:1.22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache git
COPY go.mod go.sum* ./
RUN go mod download 2>/dev/null || true
COPY . .
RUN go mod tidy && CGO_ENABLED=0 GOOS=linux go build -o /products .

FROM alpine:3.20
RUN apk add --no-cache wget
WORKDIR /app
COPY --from=builder /products /app/products
EXPOSE 8080
CMD ["/app/products"]

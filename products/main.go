package main

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"sort"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

type Product struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Description string  `json:"description"`
	Price       float64 `json:"price"`
	Stock       int     `json:"stock"`
}

type quantityBody struct {
	Quantity int `json:"quantity"`
}

type createProductBody struct {
	Name        string  `json:"name"`
	Description string  `json:"description"`
	Price       float64 `json:"price"`
	Stock       int     `json:"stock"`
}

type updateProductBody struct {
	Name        *string  `json:"name"`
	Description *string  `json:"description"`
	Price       *float64 `json:"price"`
	Stock       *int     `json:"stock"`
}

type stockResponse struct {
	ProductID string `json:"product_id"`
	Stock     int    `json:"stock"`
}

func main() {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		log.Fatal("DATABASE_URL es requerida")
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		log.Fatalf("conexión postgres: %v", err)
	}
	defer pool.Close()

	if err := runMigrations(ctx, pool); err != nil {
		log.Fatalf("migraciones: %v", err)
	}

	r := chi.NewRouter()
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)

	r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		if err := pool.Ping(r.Context()); err != nil {
			http.Error(w, "unhealthy", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})

	r.Route("/products", func(r chi.Router) {
		r.Get("/", listProducts(pool))
		r.Post("/", createProduct(pool))
		r.Get("/{id}", getProduct(pool))
		r.Put("/{id}", updateProduct(pool))
		r.Delete("/{id}", deleteProduct(pool))
		r.Post("/{id}/reserve", reserveStock(pool))
		r.Post("/{id}/release", releaseStock(pool))
	})

	log.Printf("products escuchando en :%s", port)
	if err := http.ListenAndServe(":"+port, r); err != nil {
		log.Fatal(err)
	}
}

func runMigrations(ctx context.Context, pool *pgxpool.Pool) error {
	entries, err := migrationsFS.ReadDir("migrations")
	if err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	for _, name := range names {
		sqlBytes, err := migrationsFS.ReadFile("migrations/" + name)
		if err != nil {
			return err
		}
		if _, err := pool.Exec(ctx, string(sqlBytes)); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
		log.Printf("migración aplicada: %s", name)
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func listProducts(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := pool.Query(r.Context(),
			`SELECT id::text, name, description, price, stock FROM products ORDER BY name`)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		defer rows.Close()

		products := []Product{}
		for rows.Next() {
			var p Product
			if err := rows.Scan(&p.ID, &p.Name, &p.Description, &p.Price, &p.Stock); err != nil {
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			products = append(products, p)
		}
		writeJSON(w, http.StatusOK, products)
	}
}

func getProduct(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		p, err := fetchProduct(r.Context(), pool, id)
		if err != nil {
			writeError(w, http.StatusNotFound, "producto no encontrado")
			return
		}
		writeJSON(w, http.StatusOK, p)
	}
}

func fetchProduct(ctx context.Context, pool *pgxpool.Pool, id string) (*Product, error) {
	var p Product
	err := pool.QueryRow(ctx,
		`SELECT id::text, name, description, price, stock FROM products WHERE id = $1`, id).
		Scan(&p.ID, &p.Name, &p.Description, &p.Price, &p.Stock)
	if err != nil {
		return nil, err
	}
	return &p, nil
}

func createProduct(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body createProductBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, "json inválido")
			return
		}
		if body.Name == "" || body.Stock < 0 || body.Price < 0 {
			writeError(w, http.StatusBadRequest, "datos inválidos")
			return
		}

		id := uuid.New().String()
		_, err := pool.Exec(r.Context(),
			`INSERT INTO products (id, name, description, price, stock) VALUES ($1, $2, $3, $4, $5)`,
			id, body.Name, body.Description, body.Price, body.Stock)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		p, _ := fetchProduct(r.Context(), pool, id)
		writeJSON(w, http.StatusCreated, p)
	}
}

func updateProduct(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		var body updateProductBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, "json inválido")
			return
		}

		current, err := fetchProduct(r.Context(), pool, id)
		if err != nil {
			writeError(w, http.StatusNotFound, "producto no encontrado")
			return
		}

		name := current.Name
		desc := current.Description
		price := current.Price
		stock := current.Stock
		if body.Name != nil {
			name = *body.Name
		}
		if body.Description != nil {
			desc = *body.Description
		}
		if body.Price != nil {
			price = *body.Price
		}
		if body.Stock != nil {
			stock = *body.Stock
		}
		if stock < 0 || price < 0 {
			writeError(w, http.StatusBadRequest, "stock o precio inválido")
			return
		}

		_, err = pool.Exec(r.Context(),
			`UPDATE products SET name=$1, description=$2, price=$3, stock=$4 WHERE id=$5`,
			name, desc, price, stock, id)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		p, _ := fetchProduct(r.Context(), pool, id)
		writeJSON(w, http.StatusOK, p)
	}
}

func deleteProduct(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		tag, err := pool.Exec(r.Context(), `DELETE FROM products WHERE id = $1`, id)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if tag.RowsAffected() == 0 {
			writeError(w, http.StatusNotFound, "producto no encontrado")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func reserveStock(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		var body quantityBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Quantity <= 0 {
			writeError(w, http.StatusBadRequest, "quantity debe ser > 0")
			return
		}

		var remaining int
		err := pool.QueryRow(r.Context(),
			`UPDATE products SET stock = stock - $1
			 WHERE id = $2 AND stock >= $1
			 RETURNING stock`,
			body.Quantity, id).Scan(&remaining)
		if err != nil {
			writeError(w, http.StatusConflict, "stock insuficiente")
			return
		}
		writeJSON(w, http.StatusOK, stockResponse{ProductID: id, Stock: remaining})
	}
}

func releaseStock(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := chi.URLParam(r, "id")
		var body quantityBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Quantity <= 0 {
			writeError(w, http.StatusBadRequest, "quantity debe ser > 0")
			return
		}

		var remaining int
		err := pool.QueryRow(r.Context(),
			`UPDATE products SET stock = stock + $1 WHERE id = $2 RETURNING stock`,
			body.Quantity, id).Scan(&remaining)
		if err != nil {
			writeError(w, http.StatusNotFound, "producto no encontrado")
			return
		}
		writeJSON(w, http.StatusOK, stockResponse{ProductID: id, Stock: remaining})
	}
}

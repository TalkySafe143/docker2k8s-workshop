INSERT INTO products (id, name, description, price, stock) VALUES
    ('11111111-1111-1111-1111-111111111101', 'Laptop Pro 14', 'Portátil ligero para desarrollo', 1299.99, 25),
    ('11111111-1111-1111-1111-111111111102', 'Teclado Mecánico', 'Switches rojos, layout ES', 89.50, 80),
    ('11111111-1111-1111-1111-111111111103', 'Monitor 27 4K', 'Panel IPS, 60Hz', 349.00, 40),
    ('11111111-1111-1111-1111-111111111104', 'Auriculares BT', 'Cancelación de ruido', 159.99, 60),
    ('11111111-1111-1111-1111-111111111105', 'Libro Clean Code', 'Edición en inglés', 42.00, 100),
    ('11111111-1111-1111-1111-111111111106', 'Hub USB-C', '7 puertos con HDMI', 54.90, 55),
    ('11111111-1111-1111-1111-111111111107', 'Webcam HD', '1080p con micrófono', 69.00, 35),
    ('11111111-1111-1111-1111-111111111108', 'Silla Ergonómica', 'Soporte lumbar ajustable', 299.00, 15)
ON CONFLICT (id) DO NOTHING;

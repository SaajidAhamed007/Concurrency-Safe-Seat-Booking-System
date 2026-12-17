-- Sample data for development & testing
-- All users share password: Password1!

-- ============================================
-- SAMPLE USERS
-- ============================================
INSERT INTO users (email, password_hash, name, role) VALUES
('organizer@example.com', '$2b$10$H1FeJQWo.ErgbRUX4gDb.ONRnLyPjGAI.wSGFcytx2v2fo3HM99/S', 'John Organizer', 'organizer'),
('attendee1@example.com', '$2b$10$H1FeJQWo.ErgbRUX4gDb.ONRnLyPjGAI.wSGFcytx2v2fo3HM99/S', 'Alice Attendee', 'attendee'),
('attendee2@example.com', '$2b$10$H1FeJQWo.ErgbRUX4gDb.ONRnLyPjGAI.wSGFcytx2v2fo3HM99/S', 'Bob Attendee', 'attendee'),
('attendee3@example.com', '$2b$10$H1FeJQWo.ErgbRUX4gDb.ONRnLyPjGAI.wSGFcytx2v2fo3HM99/S', 'Charlie Attendee', 'attendee')
ON CONFLICT (email) DO NOTHING;

-- ============================================
-- SAMPLE EVENTS
-- ============================================
INSERT INTO events (organizer_id, title, description, category, venue, date_time, status, capacity, banner_url) VALUES
(
    (SELECT id FROM users WHERE email = 'organizer@example.com' LIMIT 1),
    'Summer Music Festival 2026',
    'A grand summer music festival featuring international artists',
    'Music',
    'Central Park Amphitheater',
    '2026-07-15 18:00:00',
    'published',
    500,
    'https://images.unsplash.com/photo-1464983953574-0892a716854b?auto=format&fit=crop&w=800&q=80'
),
(
    (SELECT id FROM users WHERE email = 'organizer@example.com' LIMIT 1),
    'Tech Conference 2026',
    'Annual tech conference with keynotes and workshops',
    'Technology',
    'Convention Center Hall A',
    '2026-08-20 09:00:00',
    'published',
    1000,
    'https://images.unsplash.com/photo-1515378791036-0648a3ef77b2?auto=format&fit=crop&w=800&q=80'
),
(
    (SELECT id FROM users WHERE email = 'organizer@example.com' LIMIT 1),
    'Indie Music Night',
    'Local indie bands live',
    'Music',
    'Downtown Hall',
    '2026-09-12 20:00:00',
    'published',
    40,
    'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=800&q=80'
);

-- ============================================
-- SAMPLE SEAT TIERS
-- ============================================
INSERT INTO seat_tiers (event_id, tier_name, tier_type, price, capacity) VALUES
(
    (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1),
    'General Admission', 'GENERAL_ADMISSION', 50.00, 300
),
(
    (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1),
    'VIP Seating', 'VIP', 100.00, 150
),
(
    (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1),
    'Premium Front Row', 'PREMIUM', 150.00, 50
),
(
    (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1),
    'Standard Pass', 'GENERAL_ADMISSION', 75.00, 600
),
(
    (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1),
    'Premium Pass', 'VIP', 150.00, 300
),
(
    (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1),
    'Executive Pass', 'PREMIUM', 250.00, 100
),
(
    (SELECT id FROM events WHERE title = 'Indie Music Night' LIMIT 1),
    'General Admission', 'GENERAL_ADMISSION', 25.00, 40
)
ON CONFLICT DO NOTHING;

-- ============================================
-- SAMPLE SEATS
-- ============================================
INSERT INTO seats (event_id, tier_id, seat_number, status)
SELECT
    (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1),
    (SELECT id FROM seat_tiers WHERE tier_name = 'General Admission' AND event_id = (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1) LIMIT 1),
    CONCAT('GA-', seq),
    'available'
FROM generate_series(1, 20) seq
ON CONFLICT DO NOTHING;

INSERT INTO seats (event_id, tier_id, seat_number, status)
SELECT
    (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1),
    (SELECT id FROM seat_tiers WHERE tier_name = 'VIP Seating' AND event_id = (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1) LIMIT 1),
    CONCAT('VIP-', seq),
    'available'
FROM generate_series(1, 10) seq
ON CONFLICT DO NOTHING;

INSERT INTO seats (event_id, tier_id, seat_number, status)
SELECT
    (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1),
    (SELECT id FROM seat_tiers WHERE tier_name = 'Premium Front Row' AND event_id = (SELECT id FROM events WHERE title = 'Summer Music Festival 2026' LIMIT 1) LIMIT 1),
    CONCAT('PREMIUM-', seq),
    'available'
FROM generate_series(1, 5) seq
ON CONFLICT DO NOTHING;

INSERT INTO seats (event_id, tier_id, seat_number, status)
SELECT
    (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1),
    (SELECT id FROM seat_tiers WHERE tier_name = 'Standard Pass' AND event_id = (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1) LIMIT 1),
    CONCAT('STD-', seq),
    'available'
FROM generate_series(1, 30) seq
ON CONFLICT DO NOTHING;

INSERT INTO seats (event_id, tier_id, seat_number, status)
SELECT
    (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1),
    (SELECT id FROM seat_tiers WHERE tier_name = 'Premium Pass' AND event_id = (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1) LIMIT 1),
    CONCAT('PREM-', seq),
    'available'
FROM generate_series(1, 15) seq
ON CONFLICT DO NOTHING;

INSERT INTO seats (event_id, tier_id, seat_number, status)
SELECT
    (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1),
    (SELECT id FROM seat_tiers WHERE tier_name = 'Executive Pass' AND event_id = (SELECT id FROM events WHERE title = 'Tech Conference 2026' LIMIT 1) LIMIT 1),
    CONCAT('EXEC-', seq),
    'available'
FROM generate_series(1, 5) seq
ON CONFLICT DO NOTHING;

INSERT INTO seats (event_id, tier_id, seat_number, status)
SELECT
    (SELECT id FROM events WHERE title = 'Indie Music Night' LIMIT 1),
    (SELECT id FROM seat_tiers WHERE tier_name = 'General Admission' AND event_id = (SELECT id FROM events WHERE title = 'Indie Music Night' LIMIT 1) LIMIT 1),
    CONCAT('A-', seq),
    'available'
FROM generate_series(1, 40) seq
ON CONFLICT DO NOTHING;

import pool from '../utils/db.js';

export const getEvents = async (req, res) => {
  try {
    const status = req.query.status || 'published';
    const result = await pool.query(
      `SELECT e.id, e.title, e.description, e.category, e.venue, e.date_time,
              e.status, e.capacity, e.banner_url,
              COALESCE(MIN(st.price), 0) AS starting_price
       FROM events e
       LEFT JOIN seat_tiers st ON st.event_id = e.id
       WHERE e.status = $1
       GROUP BY e.id
       ORDER BY e.date_time ASC`,
      [status]
    );
    res.json({ data: result.rows });
  } catch (err) {
    console.error('Get events error:', err.message);
    res.status(500).json({ error: 'Failed to fetch events' });
  }
};

export const getEventById = async (req, res) => {
  try {
    const eventId = req.params.id;
    const eventResult = await pool.query(
      `SELECT id, title, description, category, venue, date_time, status, capacity, banner_url
       FROM events WHERE id = $1`,
      [eventId]
    );

    if (!eventResult.rows.length) {
      return res.status(404).json({ error: 'Event not found' });
    }

    const tiersResult = await pool.query(
      `SELECT id, tier_name, tier_type, price, capacity
       FROM seat_tiers WHERE event_id = $1 ORDER BY price ASC`,
      [eventId]
    );

    res.json({
      data: {
        ...eventResult.rows[0],
        tiers: tiersResult.rows,
      },
    });
  } catch (err) {
    console.error('Get event error:', err.message);
    res.status(500).json({ error: 'Failed to fetch event' });
  }
};

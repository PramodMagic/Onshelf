'use strict';
// Purana endpoint hata diya gaya hai (naya system: login + roles). Ye file bas safe jawab deti hai.
module.exports = (req, res) => {
  res.status(410).json({ error: 'gone' });
};

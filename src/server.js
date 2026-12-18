import dotenv from 'dotenv';
import { app } from './app.js';
import { sequelize } from './config/database.js';

dotenv.config();
const PORT = process.env.PORT || 3000;

async function start() {
  try {
    await sequelize.authenticate();
    await sequelize.sync();
    app.listen(PORT, () => console.log(`Server pe http://localhost:${PORT}`));
  } catch (err) {
    console.error('Eroare la pornire:', err);
    process.exit(1);
  }
}

start();
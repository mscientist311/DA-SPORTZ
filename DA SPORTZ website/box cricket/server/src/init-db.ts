import 'dotenv/config'
import { BookingStore } from './store.js'

const database = new BookingStore(process.env.DATABASE_PATH ?? 'data/cricket.sqlite')
database.close()
console.info(`SQLite database initialized at ${process.env.DATABASE_PATH ?? 'data/cricket.sqlite'}`)
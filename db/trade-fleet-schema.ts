import { foreignKey, index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const tradeFleetVehicles = sqliteTable("trade_fleet_vehicles", {
  id: text("id").primaryKey().notNull(),
  ownerUid: text("owner_uid").notNull(),
  name: text("name").notNull(),
  serial: text("serial").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  lastContact: integer("last_contact"),
}, table => [
  uniqueIndex("fleet_vehicle_owner_id").on(table.ownerUid, table.id),
  uniqueIndex("fleet_vehicle_serial").on(table.ownerUid, table.serial),
  uniqueIndex("fleet_vehicle_name").on(table.ownerUid, table.name),
]);

// Browser leases lapse after missed updates. Native and vehicle shares last at most one shift.
export const tradeFleetShares = sqliteTable("trade_fleet_shares", {
  id: text("id").primaryKey().notNull(),
  ownerUid: text("owner_uid").notNull(),
  memberId: text("member_id").notNull(),
  actorUid: text("actor_uid").notNull(),
  backgroundTokenHash: text("background_token_hash"),
  fieldSessionId: text("field_session_id"),
  vehicleId: text("vehicle_id"),
  startedAt: integer("started_at").notNull(),
  endsAt: integer("ends_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  lat: real("lat"),
  lng: real("lng"),
  accuracy: real("accuracy"),
  capturedAt: integer("captured_at"),
}, table => [
  uniqueIndex("fleet_share_person").on(table.ownerUid, table.memberId),
  uniqueIndex("fleet_share_vehicle").on(table.ownerUid, table.vehicleId),
  index("fleet_share_expiry").on(table.expiresAt),
  foreignKey({ columns: [table.ownerUid, table.vehicleId], foreignColumns: [tradeFleetVehicles.ownerUid, tradeFleetVehicles.id] }).onDelete("cascade"),
]);

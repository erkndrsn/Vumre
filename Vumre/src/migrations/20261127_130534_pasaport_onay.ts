import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` ADD \`review_status\` text DEFAULT 'pending';`)
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` ADD \`review_note\` text;`)
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` ADD \`reviewed_at\` text;`)
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` ADD \`requested_at\` text;`)
  await db.run(sql`CREATE INDEX \`pilgrim_documents_review_status_idx\` ON \`pilgrim_documents\` (\`review_status\`);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP INDEX \`pilgrim_documents_review_status_idx\`;`)
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` DROP COLUMN \`review_status\`;`)
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` DROP COLUMN \`review_note\`;`)
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` DROP COLUMN \`reviewed_at\`;`)
  await db.run(sql`ALTER TABLE \`pilgrim_documents\` DROP COLUMN \`requested_at\`;`)
}

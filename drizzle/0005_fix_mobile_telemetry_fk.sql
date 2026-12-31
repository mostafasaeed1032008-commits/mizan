-- Fix mobile_daily_telemetry.device_id FK delete action to match Drizzle schema (ON DELETE CASCADE).
-- إصلاح سلوك حذف المفتاح الأجنبي لعمود device_id ليطابق مخطط Drizzle (ON DELETE CASCADE).
--
-- ملاحظة: هذا الملف إضافي ولا يُطبَّق تلقائيًا. يُطبَّق يدويًا فقط بعد موافقة المالك.
-- Note: additive migration — apply manually only after owner approval.
-- If the constraint name differs in your database, verify it first with:
--   \d mobile_daily_telemetry
-- (Expected default name: mobile_daily_telemetry_device_id_fkey)
--
-- Safe to re-run: DROP CONSTRAINT IF EXISTS followed by ADD CONSTRAINT.
ALTER TABLE mobile_daily_telemetry
  DROP CONSTRAINT IF EXISTS mobile_daily_telemetry_device_id_fkey;
ALTER TABLE mobile_daily_telemetry
  ADD CONSTRAINT mobile_daily_telemetry_device_id_fkey
  FOREIGN KEY (device_id) REFERENCES mobile_devices(id) ON DELETE CASCADE;

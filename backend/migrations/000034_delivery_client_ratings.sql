BEGIN;

-- 客户星级与摄影师星级分开保存：客户 5 星进入精修选片，4 星用于下载，3 星观察，1—2 星不要。
ALTER TABLE delivery_rounds ADD COLUMN client_ratings jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN delivery_rounds.client_ratings IS '客户星级映射，键为照片业务 UUID，值为 1—5 星；与摄影师 delivery_photos.rating 独立';

-- 旧轮次保留既有选择：把已选照片初始化为客户 5 星，避免升级后选片数量显示为零。
UPDATE delivery_rounds AS r
SET client_ratings = COALESCE(
  (SELECT jsonb_object_agg(photo_id::text, 5) FROM unnest(r.selected_ids) AS photo_id),
  '{}'::jsonb
)
WHERE r.client_ratings = '{}'::jsonb AND cardinality(r.selected_ids) > 0;

COMMIT;

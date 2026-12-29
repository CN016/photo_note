BEGIN;

-- 策划卡片补充拍摄内容与定位坐标；旧项目保持空内容、无坐标，仍可按地点文字导航。
ALTER TABLE projects
    ADD COLUMN shoot_content varchar(120) NOT NULL DEFAULT '',
    ADD COLUMN shoot_location_lat double precision,
    ADD COLUMN shoot_location_lng double precision,
    ADD CONSTRAINT ck_projects_shoot_location_pair CHECK ((shoot_location_lat IS NULL) = (shoot_location_lng IS NULL)),
    ADD CONSTRAINT ck_projects_shoot_location_lat CHECK (shoot_location_lat IS NULL OR shoot_location_lat BETWEEN -90 AND 90),
    ADD CONSTRAINT ck_projects_shoot_location_lng CHECK (shoot_location_lng IS NULL OR shoot_location_lng BETWEEN -180 AND 180);

COMMENT ON COLUMN projects.shoot_content IS '拍摄内容/拍摄类型，例如家庭纪实、婚礼、旅拍；最多 120 字符，空字符串表示尚未填写';
COMMENT ON COLUMN projects.shoot_location_lat IS '拍摄地点纬度（WGS84 十进制度）；与经度同时为空或同时存在，不设外键';
COMMENT ON COLUMN projects.shoot_location_lng IS '拍摄地点经度（WGS84 十进制度）；与纬度同时为空或同时存在，不用于权限或组织范围判断';
COMMENT ON COLUMN projects.shoot_kind IS '拍摄形式：photo 照片、video 视频；空字符串表示尚未选择，与可自定义的拍摄内容独立';

COMMIT;

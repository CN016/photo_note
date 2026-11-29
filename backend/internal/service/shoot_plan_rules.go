package service

import (
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/photo-nini/backend/internal/model"
)

// shootPlanLocaleText 根据生成语言在中文和英文候选之间选择，避免规则基线在英文界面出现整段中文。
// 标签名称例外：灵感库自动标签使用固定中文词表，为保证点击筛选可命中，标签数据始终使用中文名称。
func shootPlanLocaleText(locale, zh, en string) string {
	if strings.EqualFold(locale, "en-US") {
		return en
	}
	return zh
}

// shootPlanPeople 汇总从问卷和项目人物称呼中推导出的人数与人群特征。
// 人数未知时为 0，后续标签和参考图匹配会跳过人数相关规则。
type shootPlanPeople struct {
	Count     int
	HasChild  bool
	HasElder  bool
	BabyAge   string
	BabyGirl  bool
	FamilyTag string
}

var shootPlanChildWords = []string{"宝宝", "孩子", "儿子", "女儿", "小朋友", "婴儿", "男宝", "女宝", "baby", "child", "kid", "son", "daughter"}
var shootPlanElderWords = []string{"爷爷", "奶奶", "外公", "外婆", "老人", "长辈", "祖父", "祖母", "grandma", "grandpa", "elder", "grandparent"}

// shootPlanContainsAny 用于场景和人群关键词匹配，统一转小写以兼容英文输入。
func shootPlanContainsAny(value string, words []string) bool {
	lower := strings.ToLower(value)
	for _, word := range words {
		if strings.Contains(lower, strings.ToLower(word)) {
			return true
		}
	}
	return false
}

// shootPlanNumber 优先解析明确的人数表达，避免把宝宝年龄或日期误当成总人数。
// 支持“5人/3位/一家三口”和常见中文数字；无法确定时返回 0。
func shootPlanNumber(value string) int {
	for index, symbol := range value {
		if symbol < '0' || symbol > '9' {
			continue
		}
		end := index
		for end < len(value) && value[end] >= '0' && value[end] <= '9' {
			end++
		}
		number, err := strconv.Atoi(value[index:end])
		if err != nil || number < 1 || number > 30 {
			continue
		}
		rest := strings.TrimLeft(value[end:], " 　")
		if strings.HasPrefix(rest, "人") || strings.HasPrefix(rest, "口") || strings.HasPrefix(rest, "位") {
			return number
		}
	}
	chineseDigits := map[rune]int{'一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10}
	runes := []rune(value)
	for index, symbol := range runes {
		number, exists := chineseDigits[symbol]
		if !exists || index+1 >= len(runes) {
			continue
		}
		if runes[index+1] == '人' || runes[index+1] == '口' || runes[index+1] == '位' {
			return number
		}
	}
	return 0
}

// detectShootPlanPeople 结合问卷人数、人物描述和项目人物称呼推导人群特征。
// 问卷明确填写的宝宝年龄和性别优先，未填写时仅根据文字判断是否有小朋友或长辈。
func detectShootPlanPeople(project model.Project, questionnaire ShootPlanQuestionnaire) shootPlanPeople {
	description := strings.TrimSpace(questionnaire.People)
	if description == "" {
		description = project.Shooting.Person
	}
	result := shootPlanPeople{BabyAge: strings.TrimSpace(questionnaire.BabyAge), BabyGirl: questionnaire.BabyGender == "girl"}
	if questionnaire.PeopleCount > 0 {
		result.Count = questionnaire.PeopleCount
	} else {
		result.Count = shootPlanNumber(description)
	}
	result.HasChild = result.BabyAge != "" || shootPlanContainsAny(description, shootPlanChildWords)
	result.HasElder = shootPlanContainsAny(description, shootPlanElderWords)
	switch {
	case result.HasElder && result.HasChild:
		result.FamilyTag = "多代同堂"
	case result.Count == 1:
		result.FamilyTag = "单人"
	case result.Count == 2 && !result.HasChild:
		result.FamilyTag = "双人"
	case result.HasChild:
		result.FamilyTag = "三口之家"
	case result.Count >= 3:
		result.FamilyTag = "家庭合影"
	}
	return result
}

// shootPlanScene 是按场景关键字归一化的规则场景，用于选择构图和说明文案。
type shootPlanScene struct {
	Key  string
	Tags []string
}

// detectShootPlanScene 读取问卷地点，缺失时回落到项目拍摄地点；只做确定性关键词归类。
func detectShootPlanScene(location string) shootPlanScene {
	switch {
	case shootPlanContainsAny(location, []string{"海边", "沙滩", "海岸", "beach", "sea", "coast"}):
		return shootPlanScene{Key: "beach", Tags: []string{"海边", "沙滩", "户外"}}
	case shootPlanContainsAny(location, []string{"公园", "绿地", "草坪", "park", "lawn"}):
		return shootPlanScene{Key: "park", Tags: []string{"公园", "户外", "草地"}}
	case shootPlanContainsAny(location, []string{"园林", "古风", "古镇", "庭院", "garden", "ancient"}):
		return shootPlanScene{Key: "garden", Tags: []string{"古风", "园林", "户外"}}
	case shootPlanContainsAny(location, []string{"街", "城市", "street", "city"}):
		return shootPlanScene{Key: "street", Tags: []string{"街拍", "城市", "户外"}}
	case shootPlanContainsAny(location, []string{"山", "森林", "树林", "forest", "mountain"}):
		return shootPlanScene{Key: "nature", Tags: []string{"自然", "户外", "森林"}}
	case shootPlanContainsAny(location, []string{"室内", "棚", "studio", "indoor", "家"}):
		return shootPlanScene{Key: "indoor", Tags: []string{"室内"}}
	case shootPlanContainsAny(location, []string{"夜", "night"}):
		return shootPlanScene{Key: "night", Tags: []string{"夜景", "户外"}}
	default:
		if strings.TrimSpace(location) != "" {
			return shootPlanScene{Key: "outdoor", Tags: []string{"户外"}}
		}
		return shootPlanScene{Key: "outdoor"}
	}
}

// shootPlanLight 是时间光线规则的结果，包含标签、方向、氛围和避坑建议。
type shootPlanLight struct {
	Key       string
	Tag       string
	Direction string
	Mood      string
	Tips      []string
}

// detectShootPlanLight 优先使用问卷中的时间描述，缺失时按中国标准时间小时归档。
// 下午与正午强光分开命名，但都提示避开顶光，符合户外拍摄的实际约束。
func detectShootPlanLight(project model.Project, questionnaire ShootPlanQuestionnaire, locale string) shootPlanLight {
	timeText := strings.TrimSpace(questionnaire.Time)
	key := ""
	switch {
	case shootPlanContainsAny(timeText, []string{"黄金", "日落", "夕阳", "傍晚", "golden", "sunset"}):
		key = "golden"
	case shootPlanContainsAny(timeText, []string{"阴", "多云", "overcast", "cloudy"}):
		key = "overcast"
	case shootPlanContainsAny(timeText, []string{"上午", "早上", "晨", "morning"}):
		key = "morning"
	case shootPlanContainsAny(timeText, []string{"中午", "正午", "noon"}):
		key = "noon"
	case shootPlanContainsAny(timeText, []string{"下午", "afternoon"}):
		key = "afternoon"
	case shootPlanContainsAny(timeText, []string{"夜", "晚上", "night"}):
		key = "night"
	case project.Shooting.StartAt != nil:
		hour := project.Shooting.StartAt.In(chinaLocation).Hour()
		switch {
		case hour >= 5 && hour < 8:
			key = "morning"
		case hour >= 8 && hour < 11:
			key = "morning"
		case hour >= 11 && hour < 16:
			key = "afternoon"
		case hour >= 16 && hour < 18:
			key = "golden"
		case hour >= 18 && hour < 19:
			key = "blue"
		default:
			key = "night"
		}
	default:
		key = "afternoon"
	}
	switch key {
	case "golden":
		return shootPlanLight{Key: key, Tag: "黄金时刻", Direction: shootPlanLocaleText(locale, "逆光/侧逆光", "backlight / side-backlight"), Mood: shootPlanLocaleText(locale, "氛围感暖调", "warm atmospheric"), Tips: []string{
			shootPlanLocaleText(locale, "提前 30 分钟到场，先拍环境与全家远景", "Arrive 30 minutes early and shoot environment and wide family frames first"),
			shootPlanLocaleText(locale, "逆光时用反光板或白墙补面部，保留发丝轮廓光", "Use a reflector or white wall to fill faces while keeping rim light"),
			shootPlanLocaleText(locale, "低机位拍光斑和剪影，避免人脸完全背光", "Shoot low for flare and silhouettes without losing faces entirely"),
		}}
	case "overcast":
		return shootPlanLight{Key: key, Tag: "阴天柔光", Direction: shootPlanLocaleText(locale, "柔光/顺光", "soft / front light"), Mood: shootPlanLocaleText(locale, "柔和通透", "soft and clean"), Tips: []string{
			shootPlanLocaleText(locale, "阴天光比小，适合拍近景和细节", "Low contrast suits close-ups and details"),
			shootPlanLocaleText(locale, "用深色树林或建筑作背景，避免大面积灰白天空", "Use dark trees or buildings as background instead of a large grey sky"),
			shootPlanLocaleText(locale, "适当提高对比和饱和度，保留皮肤质感", "Add contrast and saturation while keeping skin texture"),
		}}
	case "noon":
		return shootPlanLight{Key: key, Tag: "正午强光", Direction: shootPlanLocaleText(locale, "顶光/侧光", "top / side light"), Mood: shootPlanLocaleText(locale, "光影层次", "strong shadow layers"), Tips: []string{
			shootPlanLocaleText(locale, "避开 11:00–15:00 的正午直射，优先树荫、廊下或建筑阴影", "Avoid direct sun from 11:00–15:00; use shade, arcades or building shadows"),
			shootPlanLocaleText(locale, "用草帽、树叶或反光板柔化脸部阴影", "Soften face shadows with a hat, leaves or a reflector"),
			shootPlanLocaleText(locale, "让人物背对强光、面向反射光，避免眯眼", "Turn subjects away from harsh light and toward reflected light"),
		}}
	case "morning":
		return shootPlanLight{Key: key, Tag: "上午自然光", Direction: shootPlanLocaleText(locale, "侧光", "side light"), Mood: shootPlanLocaleText(locale, "清新通透", "fresh and airy"), Tips: []string{
			shootPlanLocaleText(locale, "上午光线干净，适合拍环境全景和走动镜头", "Morning light is clean for wide scenes and walking shots"),
			shootPlanLocaleText(locale, "顺光拍合影，侧光拍面部情绪", "Use front light for group photos and side light for expressions"),
			shootPlanLocaleText(locale, "注意树影落在脸上的斑驳，必要时换位置", "Watch dappled shadows on faces and reposition when needed"),
		}}
	case "blue":
		return shootPlanLight{Key: key, Tag: "蓝调时刻", Direction: shootPlanLocaleText(locale, "环境光/逆光", "ambient / backlight"), Mood: shootPlanLocaleText(locale, "冷调氛围", "cool atmospheric"), Tips: []string{
			shootPlanLocaleText(locale, "蓝调时刻很短，先拍全家合影，再拍单人和细节", "Blue hour is short; shoot group photos first, then singles and details"),
			shootPlanLocaleText(locale, "用手机或补光灯给面部补暖光，避免色温过冷", "Add warm fill to faces to avoid overly cool skin tones"),
			shootPlanLocaleText(locale, "保留天空层次，适当降低机位", "Keep sky detail and lower the camera angle"),
		}}
	case "night":
		return shootPlanLight{Key: key, Tag: "夜景", Direction: shootPlanLocaleText(locale, "环境光/侧光", "ambient / side light"), Mood: shootPlanLocaleText(locale, "氛围感人像", "atmospheric portrait"), Tips: []string{
			shootPlanLocaleText(locale, "用橱窗、路灯或灯串作主光，避免混合色温", "Use shop windows, street lamps or string lights and avoid mixed color temperatures"),
			shootPlanLocaleText(locale, "提高 ISO 并控制噪点，优先拍近景和特写", "Raise ISO carefully and favor close-ups and details"),
			shootPlanLocaleText(locale, "准备小型补光灯，保证宝宝面部亮度", "Bring a small fill light to keep children's faces bright"),
		}}
	default:
		return shootPlanLight{Key: "afternoon", Tag: "下午自然光", Direction: shootPlanLocaleText(locale, "侧光/侧逆光", "side / side-backlight"), Mood: shootPlanLocaleText(locale, "柔和通透", "soft and airy"), Tips: []string{
			shootPlanLocaleText(locale, "避开正午顶光，优先找树荫、礁石或建筑的阴影", "Avoid midday top light; find shade from trees, rocks or buildings"),
			shootPlanLocaleText(locale, "逆光时用反光板补面部，保留轮廓光", "Use a reflector to fill faces while keeping rim light"),
			shootPlanLocaleText(locale, "让宝宝面向光源，避免背光时脸部发灰", "Turn children toward the light so faces do not go grey"),
		}}
	}
}

// shootPlanComposition 返回场景对应的构图名称及本地化说明。
func shootPlanComposition(sceneKey, locale string) []ShootPlanComposition {
	notes := map[string][2]string{
		"引导线":  {"利用海岸线、小路或栏杆把视线带向人物", "Use shoreline, paths or railings to lead the eye to the subject"},
		"留白":   {"在人物视线方向留出空间，画面更松弛", "Leave space in the looking direction for a relaxed frame"},
		"前景虚化": {"用礁石、草叶或树枝作前景，增加层次", "Use rocks, grass or branches as a blurred foreground"},
		"三分法":  {"把人物眼睛放在三分线交点，避免居中僵硬", "Place eyes near thirds intersections to avoid stiff centering"},
		"框架构图": {"用门洞、窗棂或树丛框住人物", "Frame subjects with doorways, windows or foliage"},
		"对称":   {"利用建筑或水面倒影形成对称，适合全家合影", "Use architecture or water reflections for family portraits"},
		"对角线":  {"沿街道或台阶形成对角线，增加动势", "Use streets or steps as diagonals for movement"},
	}
	pick := func(name string) ShootPlanComposition {
		value := notes[name]
		return ShootPlanComposition{Name: name, Note: shootPlanLocaleText(locale, value[0], value[1])}
	}
	switch sceneKey {
	case "beach":
		return []ShootPlanComposition{pick("引导线"), pick("留白"), pick("前景虚化"), pick("三分法")}
	case "park":
		return []ShootPlanComposition{pick("框架构图"), pick("前景虚化"), pick("三分法"), pick("引导线")}
	case "garden":
		return []ShootPlanComposition{pick("框架构图"), pick("对称"), pick("留白"), pick("前景虚化")}
	case "street":
		return []ShootPlanComposition{pick("引导线"), pick("对角线"), pick("框架构图"), pick("三分法")}
	case "indoor":
		return []ShootPlanComposition{pick("框架构图"), pick("留白"), pick("三分法")}
	case "nature":
		return []ShootPlanComposition{pick("引导线"), pick("留白"), pick("三分法"), pick("前景虚化")}
	default:
		return []ShootPlanComposition{pick("三分法"), pick("留白"), pick("引导线"), pick("前景虚化")}
	}
}

// shootPlanShotSizes 按人群特征给出景别配比基线，总张数用于现场分配拍摄时间。
// 宝宝和单人拍摄提高近景、特写占比，多代同堂提高远景和全景占比。
func shootPlanShotSizes(people shootPlanPeople, scene shootPlanScene, locale string) []ShootPlanShotSize {
	counts := map[string]int{"wide": 2, "full": 4, "medium": 6, "close": 3, "detail": 2}
	if people.Count == 1 {
		counts = map[string]int{"wide": 1, "full": 3, "medium": 5, "close": 5, "detail": 3}
	} else if people.HasElder && people.HasChild {
		counts = map[string]int{"wide": 3, "full": 4, "medium": 5, "close": 2, "detail": 2}
	} else if people.Count == 2 && !people.HasChild {
		counts = map[string]int{"wide": 2, "full": 4, "medium": 5, "close": 4, "detail": 2}
	} else if people.Count >= 6 {
		counts = map[string]int{"wide": 3, "full": 5, "medium": 5, "close": 2, "detail": 2}
	}
	sceneHint := map[string][2]string{
		"beach":   {"用海岸线和天空交代海边环境", "Use shoreline and sky to establish the beach"},
		"park":    {"用树林、草坪和小路交代公园环境", "Use trees, lawn and paths to establish the park"},
		"garden":  {"用门洞、回廊和庭院交代古风环境", "Use doorways, corridors and courtyards to establish the setting"},
		"street":  {"用街道纵深和建筑交代城市环境", "Use street depth and buildings to establish the city"},
		"indoor":  {"用窗光、家具和墙面交代室内环境", "Use window light, furniture and walls to establish the interior"},
		"nature":  {"用山林、草坡和天空交代自然环境", "Use hills, grass and sky to establish nature"},
		"outdoor": {"用环境全貌交代拍摄地点", "Use the wider environment to establish the location"},
	}
	hint := sceneHint[scene.Key]
	if hint[0] == "" {
		hint = sceneHint["outdoor"]
	}
	return []ShootPlanShotSize{
		{Key: "wide", Count: counts["wide"], Note: shootPlanLocaleText(locale, hint[0]+"，人物占画面较小", hint[1]+"; subject occupies a small part of the frame")},
		{Key: "full", Count: counts["full"], Note: shootPlanLocaleText(locale, "拍全身和完整动作，保留肢体互动", "Full body and complete actions with body interaction")},
		{Key: "medium", Count: counts["medium"], Note: shootPlanLocaleText(locale, "腰以上，侧重表情和对话互动", "Waist up, focusing on expressions and interaction")},
		{Key: "close", Count: counts["close"], Note: shootPlanLocaleText(locale, "胸口以上，抓眼神和面部情绪", "Chest up, capturing eyes and facial emotion")},
		{Key: "detail", Count: counts["detail"], Note: shootPlanLocaleText(locale, "小手、脚丫、牵手、发丝和道具细节", "Little hands, feet, held hands, hair and prop details")},
	}
}

// shootPlanActions 按人群组合给出可直接执行的互动引导，避免统一套用摆拍动作。
func shootPlanActions(project model.Project, people shootPlanPeople, questionnaire ShootPlanQuestionnaire, locale string) []ShootPlanAction {
	actions := make([]ShootPlanAction, 0, 5)
	if people.HasChild {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "宝宝单人", "Child alone"), Ideas: []string{
			shootPlanLocaleText(locale, "让宝宝沿沙滩或小路跑向镜头，连拍抓自然笑", "Let the child run toward the camera and burst-shoot natural smiles"),
			shootPlanLocaleText(locale, "蹲下捡贝壳、踩水或吹泡泡，摄影师低机位拍细节", "Squat to pick shells, splash or blow bubbles; shoot details from a low angle"),
			shootPlanLocaleText(locale, "叫名字后等回头，抓发丝和眼神", "Call the child's name and catch the turn, hair and eyes"),
		}})
	}
	if people.HasChild && people.Count >= 2 {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "亲子互动", "Parent-child"), Ideas: []string{
			shootPlanLocaleText(locale, "牵手慢慢走，摄影师在前方后退拍全身", "Hold hands and walk slowly while the photographer backs up for full-body frames"),
			shootPlanLocaleText(locale, "举高高、转圈或追逐，抓拍大笑和肢体张力", "Lift, spin or chase to catch laughter and body energy"),
			shootPlanLocaleText(locale, "一起堆沙、看海或额头贴额头，拍中近景", "Build sandcastles, watch the sea or touch foreheads for medium and close shots"),
		}})
	}
	if people.HasElder {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "长辈互动", "Elders"), Ideas: []string{
			shootPlanLocaleText(locale, "让长辈并排散步、聊天，摄影机位略低", "Have elders walk and chat side by side from a slightly low angle"),
			shootPlanLocaleText(locale, "长辈抱宝宝或整理衣领，抓自然的手部动作", "Elders hold the child or adjust a collar; focus on natural hands"),
			shootPlanLocaleText(locale, "全家围坐或并肩看海，拍对称全景", "Sit or stand together facing the sea for a symmetrical wide shot"),
		}})
	}
	if people.Count >= 3 {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "全家合影", "Whole family"), Ideas: []string{
			shootPlanLocaleText(locale, "先拍站姿全景，再拍坐姿和走动，避免所有人盯镜头", "Start with standing wide shots, then seated and walking frames without everyone staring at the camera"),
			shootPlanLocaleText(locale, "让家人互相看、说话或拥抱，摄影师抓拍", "Ask family members to look at, talk to or hug each other while shooting candidly"),
			shootPlanLocaleText(locale, "安排一个统一动作，如一起举手或回头", "Use one shared action such as raising hands together or looking back"),
		}})
	}
	if people.Count == 2 && !people.HasChild {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "双人互动", "Couple"), Ideas: []string{
			shootPlanLocaleText(locale, "并肩走、对视或耳语，保持自然距离", "Walk side by side, make eye contact or whisper at a natural distance"),
			shootPlanLocaleText(locale, "一个向前走一个回头，形成对角线", "One walks ahead while the other looks back to create a diagonal"),
			shootPlanLocaleText(locale, "拥抱或转圈，用连拍抓衣摆和发丝", "Hug or spin and burst-shoot clothing and hair movement"),
		}})
	}
	if people.Count == 1 {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "单人引导", "Single subject"), Ideas: []string{
			shootPlanLocaleText(locale, "走向镜头、停下、看远方，给三个连续动作", "Walk toward the camera, stop and look away as three continuous actions"),
			shootPlanLocaleText(locale, "整理头发、拉衣角或坐下托腮，拍手部细节", "Adjust hair, tug clothing or sit with a hand on the cheek for details"),
			shootPlanLocaleText(locale, "背对镜头再回头，抓转身瞬间", "Turn away then look back to catch the turning moment"),
		}})
	}
	if len(actions) == 0 {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "自然互动", "Natural interaction"), Ideas: []string{
			shootPlanLocaleText(locale, "先让拍摄对象随意走动，摄影师观察后再引导", "Let the subject move freely first, then guide after observing"),
			shootPlanLocaleText(locale, "用说话、递道具或指远方制造自然动作", "Create natural actions by talking, handing props or pointing into the distance"),
		}})
	}
	props := splitShootPlanProps(questionnaire.Props)
	if len(props) > 0 {
		actions = append(actions, ShootPlanAction{Group: shootPlanLocaleText(locale, "道具使用", "Props"), Ideas: []string{
			shootPlanLocaleText(locale, "先拍道具空镜和手部特写，再让人物自然使用", "Shoot prop still-lifes and hand details before using them naturally"),
			shootPlanLocaleText(locale, "让宝宝吹泡泡、挥草帽或追气球，摄影师抓拍反应", "Let the child blow bubbles, wave a hat or chase a balloon and catch reactions"),
		}})
	}
	return actions
}

// splitShootPlanProps 按常见分隔符拆分道具文本并去重，最多保留 5 个用于标签。
func splitShootPlanProps(value string) []string {
	fields := strings.FieldsFunc(value, func(r rune) bool {
		return r == '、' || r == '，' || r == ',' || r == '/' || r == ';' || r == '；' || r == ' '
	})
	seen := make(map[string]struct{}, len(fields))
	result := make([]string, 0, len(fields))
	for _, field := range fields {
		field = strings.TrimSpace(field)
		if field == "" || utf8.RuneCountInString(field) > 32 {
			continue
		}
		if _, exists := seen[field]; exists {
			continue
		}
		seen[field] = struct{}{}
		result = append(result, field)
		if len(result) == 5 {
			break
		}
	}
	return result
}

// detectShootPlanTags 组合场景、人物、时间和道具标签，按名称去重。
// 标签分类用于参考图加权和前端分组，不参与权限判断。
func detectShootPlanTags(project model.Project, questionnaire ShootPlanQuestionnaire, people shootPlanPeople, scene shootPlanScene, light shootPlanLight) []ShootPlanTag {
	tags := make([]ShootPlanTag, 0, 24)
	appendTag := func(name, category string) {
		name = strings.TrimSpace(name)
		if name == "" {
			return
		}
		for _, tag := range tags {
			if tag.Name == name {
				return
			}
		}
		tags = append(tags, ShootPlanTag{Name: name, Category: category, Source: "ai"})
	}
	for _, name := range scene.Tags {
		appendTag(name, "scene")
	}
	if people.Count >= 2 {
		appendTag(fmt.Sprintf("%d人合影", people.Count), "people")
	}
	if people.Count == 2 {
		appendTag("双人互动", "people")
	}
	if people.HasChild {
		appendTag("亲子", "people")
		appendTag("小朋友", "people")
	}
	if people.HasElder {
		appendTag("老人", "people")
	}
	if people.FamilyTag != "" {
		appendTag(people.FamilyTag, "people")
	}
	if people.Count == 1 {
		appendTag("单人特写", "shot")
	}
	if people.BabyAge != "" {
		appendTag(people.BabyAge+"宝宝", "people")
	}
	appendTag(light.Tag, "light")
	for _, style := range questionnaire.Styles {
		if label := shootPlanStyleLabel(style); label != "" {
			appendTag(label, "style")
		}
	}
	for _, prop := range splitShootPlanProps(questionnaire.Props) {
		appendTag(prop, "prop")
	}
	return tags
}

// shootPlanStyleLabel 把问卷风格枚举转换为灵感库使用的中文标签名。
func shootPlanStyleLabel(style string) string {
	switch style {
	case "documentary":
		return "纪实"
	case "fresh":
		return "清新"
	case "atmospheric":
		return "氛围感"
	case "ancient":
		return "古风"
	case "relaxed":
		return "松弛自然"
	case "film":
		return "胶片感"
	default:
		return ""
	}
}

// buildShootPlanBaseline 生成不依赖外部 AI 的完整规则策划和标签。
// AI 未配置、超时或返回无效内容时，用户仍能获得可直接执行的方案。
func buildShootPlanBaseline(project model.Project, questionnaire ShootPlanQuestionnaire, locale string) (ShootPlanContent, []ShootPlanTag) {
	location := strings.TrimSpace(questionnaire.Location)
	if location == "" {
		location = project.Shooting.Location
	}
	people := detectShootPlanPeople(project, questionnaire)
	scene := detectShootPlanScene(location)
	light := detectShootPlanLight(project, questionnaire, locale)
	shotSizes := shootPlanShotSizes(people, scene, locale)
	compositions := shootPlanComposition(scene.Key, locale)
	actions := shootPlanActions(project, people, questionnaire, locale)
	styles := make([]string, 0, len(questionnaire.Styles))
	for _, style := range questionnaire.Styles {
		if label := shootPlanStyleLabel(style); label != "" {
			styles = append(styles, shootPlanLocaleText(locale, label, style))
		}
	}
	styleText := strings.Join(styles, shootPlanLocaleText(locale, "、", ", "))
	if styleText == "" {
		styleText = shootPlanLocaleText(locale, "自然纪实", "natural documentary")
	}
	peopleText := shootPlanLocaleText(locale, fmt.Sprintf("%d 人", people.Count), fmt.Sprintf("%d people", people.Count))
	if people.Count == 0 {
		peopleText = shootPlanLocaleText(locale, "人数待确认", "group size to confirm")
	}
	timeText := strings.TrimSpace(questionnaire.Time)
	if timeText == "" {
		timeText = shootPlanTimeText(project)
	}
	if timeText == "" {
		timeText = light.Tag
	}
	summary := shootPlanLocaleText(locale,
		fmt.Sprintf("%s · %s · %s · %s：以自然互动为主，用远景交代环境，中近景抓表情与细节。", location, timeText, peopleText, styleText),
		fmt.Sprintf("%s · %s · %s · %s: prioritize natural interaction, establish the scene with wide shots, and capture expressions and details in medium and close frames.", location, timeText, peopleText, styleText))
	return ShootPlanContent{
		Summary:      summary,
		ShotSizes:    shotSizes,
		Compositions: compositions,
		Lighting:     ShootPlanLighting{Direction: light.Direction, Mood: light.Mood, Tips: light.Tips},
		Actions:      actions,
	}, detectShootPlanTags(project, questionnaire, people, scene, light)
}

// shootPlanTimeText 返回规则和 AI 都能使用的可读时间描述，避免生成空的时间字段。
func shootPlanTimeText(project model.Project) string {
	if project.Shooting.StartAt == nil {
		return ""
	}
	return project.Shooting.StartAt.In(chinaLocation).Format("2006-01-02 15:04")
}

// shootPlanDislikedTags 从客户“不喜欢”文本中提取可用于排除参考图的风格或问题标签。
// 只做确定性关键词匹配，不把整段自由文本当成标签，避免误排除正常参考。
func shootPlanDislikedTags(questionnaire ShootPlanQuestionnaire) []string {
	text := strings.ToLower(questionnaire.Dislikes)
	candidates := []string{"纪实", "清新", "氛围感", "古风", "松弛自然", "胶片感", "摆拍", "僵硬", "浓调色", "documentary", "fresh", "atmospheric", "ancient", "relaxed", "film", "posed", "stiff"}
	result := make([]string, 0, 3)
	for _, candidate := range candidates {
		if strings.Contains(text, strings.ToLower(candidate)) {
			result = append(result, candidate)
		}
	}
	return result
}

// shootPlanReferenceReason 生成一句匹配说明，优先说明命中的标签，其次说明人数接近。
func shootPlanReferenceReason(locale string, matchedTags []string, fallbackPeople bool) string {
	if len(matchedTags) > 0 {
		limit := matchedTags
		if len(limit) > 3 {
			limit = limit[:3]
		}
		joined := strings.Join(limit, shootPlanLocaleText(locale, "、", ", "))
		return shootPlanLocaleText(locale,
			fmt.Sprintf("命中「%s」，适合参考场景、人物组合和光线处理。", joined),
			fmt.Sprintf("Matches %s; useful for scene, group and lighting reference.", joined))
	}
	if fallbackPeople {
		return shootPlanLocaleText(locale, "人数与本次拍摄接近，适合参考构图和互动方式。", "Similar group size; useful for composition and interaction reference.")
	}
	return shootPlanLocaleText(locale, "可作为本次拍摄的构图和氛围参考。", "Can serve as a composition and mood reference for this shoot.")
}

// shootPlanTagWeight 为不同分类的标签设置匹配权重，场景和人物组合优先于光线、道具。
func shootPlanTagWeight(category string) int {
	switch category {
	case "scene":
		return 4
	case "people":
		return 3
	case "shot":
		return 2
	case "style":
		return 2
	case "light":
		return 1
	case "prop":
		return 1
	default:
		return 1
	}
}

// shootPlanNow 是规则生成和客户提交共用的时间来源，便于测试替换的边界保持单一。
func shootPlanNow() time.Time { return time.Now().UTC() }

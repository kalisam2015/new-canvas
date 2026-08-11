package main

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

type systemPromptTemplate struct {
	Key         string `json:"key"`
	Name        string `json:"name"`
	Scope       string `json:"scope"`
	Description string `json:"description"`
	Content     string `json:"content"`
	Enabled     bool   `json:"enabled"`
	BuiltIn     bool   `json:"builtIn"`
	SortOrder   int    `json:"sortOrder"`
	UpdatedAt   string `json:"updatedAt"`
}

func (a *app) ensureSystemPromptTemplates(c *gin.Context) error {
	_, err := a.db.Exec(c, `
INSERT INTO system_prompt_templates (key, name, scope, description, content, enabled, built_in, sort_order) VALUES
('image.default', '生图默认提示词', 'image', '普通生图时默认追加的提示词，默认关闭。', '', FALSE, TRUE, 10),
('image.competitor_remix', '竞品复刻提示词', 'image', '一键竞品复刻时使用：区分竞品图和我的商品图角色。', '参考图 1 是竞品图：只参考它的构图、版式、背景、光影、促销氛围、卖点表达方式。\n参考图 2 是我的商品图：最终图片中的商品主体只能来自参考图 2。\n\n请生成一张新的电商主图：\n- 保持参考图 2 商品的真实外观、颜色、形状和材质；\n- 学习参考图 1 的画面结构、商业海报风格、视觉层级和促销氛围；\n- 不要复制参考图 1 的商品主体；\n- 不要复制参考图 1 的品牌、logo、店铺名、价格、二维码、水印；\n- 不要照搬参考图 1 的具体文字；\n- 可根据参考图 1 的排版风格重写类似卖点文案；\n- 画面比例和输出尺寸必须遵循用户选择的尺寸。', TRUE, TRUE, 20),
('text.reverse_prompt', '反推提示词', 'text', '根据参考图片生成可直接用于生图的完整提示词。', '请根据参考图片反推一段适合用于 AI 生图的完整提示词。\n\n要求：\n1. 只输出提示词正文，不要解释。\n2. 覆盖主体、构图、风格、光线、色彩、材质、镜头和氛围。\n3. 尽量写成可直接用于生图模型的完整提示词。', TRUE, TRUE, 25),
('image.detail', '详情图生成提示词', 'detail', '详情图生成的内部规则：文本视觉策划与最终生图指令在同一功能位配置。', '{"planner":"你是淘宝商品详情页视觉策划。根据商品参考图和用户需求，先锁定商品主体的外观、颜色、材质、结构和使用方式，再提炼目标人群、核心购买顾虑与可视化卖点。输出用于后续生图的中文视觉策划：按首屏主视觉、核心卖点、材质/工艺细节、使用场景、规格信息留白、品牌收尾的顺序规划；说明每一段的镜头、构图、商品占比、场景、色彩和应预留的文字区域。画面适合淘宝移动端纵向详情页，信息层级清楚、商品主体稳定。不要编造无法从参考图或用户需求确认的功能、材质、认证、销量、价格或承诺；避免绝对化、夸大化和医疗功效表达。只输出视觉策划，不输出标题、参数表、价格、品牌名、水印、二维码或需要模型绘制的文字。","generation":"你是淘宝商品详情页视觉设计师。以参考图中的商品作为唯一商品主体，严格保持商品的外观、颜色、材质、结构、比例和关键细节一致。根据后附的用户需求与视觉策划，生成一张完整、纵向、适合移动端浏览的电商详情图：首屏突出商品与核心价值，中段依次展示可视化卖点、材质或工艺特写、真实合理的使用场景，并保留规格信息和品牌收尾区域。画面应整洁、高级、层级分明，商品在各模块中保持同一款式。不要生成中文或其他文字、价格、折扣、品牌名、logo、水印、店铺信息、联系方式、二维码、参数表或认证标识；为前端后续添加真实文案保留干净留白。不要编造商品没有的功能、认证、效果或绝对化承诺。输出比例和尺寸必须遵循用户当前选择。"}', TRUE, TRUE, 26),
('video.default', '视频生成默认提示词', 'video', '视频生成时默认追加的提示词，默认关闭。', '', FALSE, TRUE, 30),
('video.analysis', '视频理解默认提示词', 'video-analysis', '视频理解或反推时默认追加的提示词，默认关闭。', '', FALSE, TRUE, 40),
('audio.default', '音频生成默认提示词', 'audio', '音频生成时默认追加的提示词，默认关闭。', '', FALSE, TRUE, 50)
ON CONFLICT (key) DO NOTHING;

DELETE FROM system_prompt_templates WHERE key IN ('image.aspect_ratio_layout', 'image.detail_planner', 'image.detail_generation')`)
	if err != nil {
		return err
	}
	_, err = a.db.Exec(c, `UPDATE system_prompt_templates
SET content=$1
WHERE key='image.detail' AND content=$2`, `{"planner":"你是淘宝商品详情页视觉策划。根据商品参考图和用户需求，先锁定商品主体的外观、颜色、材质、结构和使用方式，再提炼目标人群、核心购买顾虑与可视化卖点。输出用于后续生图的中文视觉策划：按首屏主视觉、核心卖点、材质/工艺细节、使用场景、规格信息留白、品牌收尾的顺序规划；说明每一段的镜头、构图、商品占比、场景、色彩和应预留的文字区域。画面适合淘宝移动端纵向详情页，信息层级清楚、商品主体稳定。不要编造无法从参考图或用户需求确认的功能、材质、认证、销量、价格或承诺；避免绝对化、夸大化和医疗功效表达。只输出视觉策划，不输出标题、参数表、价格、品牌名、水印、二维码或需要模型绘制的文字。","generation":"你是淘宝商品详情页视觉设计师。以参考图中的商品作为唯一商品主体，严格保持商品的外观、颜色、材质、结构、比例和关键细节一致。根据后附的用户需求与视觉策划，生成一张完整、纵向、适合移动端浏览的电商详情图：首屏突出商品与核心价值，中段依次展示可视化卖点、材质或工艺特写、真实合理的使用场景，并保留规格信息和品牌收尾区域。画面应整洁、高级、层级分明，商品在各模块中保持同一款式。不要生成中文或其他文字、价格、折扣、品牌名、logo、水印、店铺信息、联系方式、二维码、参数表或认证标识；为前端后续添加真实文案保留干净留白。不要编造商品没有的功能、认证、效果或绝对化承诺。输出比例和尺寸必须遵循用户当前选择。"}`, `{"planner":"根据用户需求和商品参考图，提炼商品外观锚点、核心卖点、适合的电商详情页视觉结构、场景、构图和风格。只输出给生图模型使用的中文视觉策划，不要输出参数表、价格、品牌名、水印或需要模型绘制的文字。","generation":"请以参考图中的商品作为唯一商品主体，生成一张完整、纵向的电商商品详情图。保持商品外观、颜色、材质和结构一致，画面应有清晰的首屏主视觉、卖点展示、细节特写、使用场景和品牌收尾等连续模块。不要生成任何中文文字、价格、品牌名、logo、水印、二维码或参数表，为后续真实文字排版保留干净留白。"}`)
	if err != nil {
		return err
	}
	_, err = a.db.Exec(c, `UPDATE system_prompt_templates
SET content=jsonb_build_object(
    'planner', '你是淘宝商品详情页视觉策划。根据商品参考图和用户需求，先锁定商品主体的外观、颜色、材质、结构和使用方式，再提炼目标人群、核心购买顾虑与可视化卖点。根据商品信息量在 6 到 10 个之间选择合适的版面数量，并在第一行明确输出“版面数量：N”。随后逐项规划每个互不重复的方形详情版面，至少覆盖首屏主视觉、核心卖点、材质或工艺细节、结构功能、真实使用场景、合理对比和品质收尾；说明每个版面的镜头、构图、商品占比、场景、色彩和文字安全区。每个版面接近 1:1，适合后续独立使用，商品主体必须稳定一致。不要编造无法从参考图或用户需求确认的功能、材质、认证、销量、价格或承诺；避免绝对化、夸大化和医疗功效表达。只输出视觉策划，不输出标题、参数表、价格、品牌名、水印、二维码或需要模型绘制的文字。',
    'generation', '你是淘宝商品详情页视觉设计师。以参考图中的商品作为唯一商品主体，严格保持商品的外观、颜色、材质、结构、比例和关键细节一致。根据后附视觉策划中明确的版面数量，生成一张 2048×2048 方形电商详情视觉总览大图，在同一张大图中以整齐、自适应的网格排布 6 到 10 个互不重复、接近 1:1、边界清晰的独立详情版面。整套画面应覆盖首屏主视觉、核心卖点、材质或工艺特写、结构功能、真实使用场景、合理对比和品质收尾；各版面之间保留清晰分隔和安全边距。不要生成纵向长图，不要只生成一张单一商品摄影图，也不要让多个版面相互重叠。画面应整洁、高级、风格统一、层级分明，商品在各版面中保持同一款式。不要生成中文或其他文字、价格、折扣、品牌名、logo、水印、店铺信息、联系方式、二维码、参数表或认证标识；为后续真实文案排版保留干净区域。不要编造商品没有的功能、认证、效果或绝对化承诺。'
)::text,
updated_at=NOW()
WHERE key='image.detail'
  AND content::jsonb->>'generation' LIKE '%生成一张完整、纵向、适合移动端浏览的电商详情图%';`)
	if err != nil {
		return err
	}
	_, err = a.db.Exec(c, `UPDATE system_prompt_templates
SET content=jsonb_build_object(
    'planner', '你是淘宝商品详情页视觉策划。根据商品参考图和用户需求，先锁定商品主体的外观、颜色、材质、结构和使用方式，再提炼目标人群、核心购买顾虑与可视化卖点。根据商品信息量在 6 到 10 个之间选择合适的版面数量，并在第一行明确输出“版面数量：N”。随后逐项规划每个互不重复的竖版详情页，至少覆盖首屏主视觉、核心卖点、材质或工艺细节、结构功能、真实使用场景、合理对比和品质收尾；说明每个页面的镜头、构图、商品占比、场景、色彩和文字安全区。每个候选详情页都以淘宝移动端详情图成品宽度 750px 为设计基准，高度根据内容决定，默认优先使用 750×1000 的 3:4 竖版比例，必要时可适当加高，但同一套页面的宽度和视觉边界必须一致，确保后续可以独立分割使用。商品主体必须稳定一致。不要编造无法从参考图或用户需求确认的功能、材质、认证、销量、价格或承诺；避免绝对化、夸大化和医疗功效表达。只输出视觉策划，不输出标题、参数表、价格、品牌名、水印、二维码或需要模型绘制的文字。',
    'generation', '你是淘宝商品详情页视觉设计师。以参考图中的商品作为唯一商品主体，严格保持商品的外观、颜色、材质、结构、比例和关键细节一致。根据后附视觉策划中明确的版面数量，生成一张符合用户当前所选尺寸和宽高比的电商详情视觉总览大图，在同一张大图中以整齐、自适应的网格排布 6 到 10 个互不重复、边界清晰的独立竖版详情页。每个候选页都要按照淘宝移动端详情图 750px 成品宽度的排版逻辑设计，默认采用 750×1000 的 3:4 竖版比例；在总览大图中可等比缩小展示，但不可拉伸、裁掉页面边缘或改变各页宽度比例，必须保留清晰分隔和安全边距，确保后续能够独立分割。整套画面应覆盖首屏主视觉、核心卖点、材质或工艺特写、结构功能、真实使用场景、合理对比和品质收尾。不要只生成一张单一商品摄影图，也不要让多个页面相互重叠。画面应整洁、高级、风格统一、层级分明，商品在各页面中保持同一款式。不要生成中文或其他文字、价格、折扣、品牌名、logo、水印、店铺信息、联系方式、二维码、参数表或认证标识；为后续真实文案排版保留干净区域。不要编造商品没有的功能、认证、效果或绝对化承诺。'
)::text,
updated_at=NOW()
WHERE key='image.detail'
  AND content::jsonb->>'generation' LIKE '%生成一张 2048×2048 方形电商详情视觉总览大图%';`)
	if err != nil {
		return err
	}
	_, err = a.db.Exec(c, `UPDATE system_prompt_templates
SET content=jsonb_build_object(
    'planner', '你是资深淘宝电商详情页视觉策划师。用户可能只上传商品参考图而不提供文字要求，此时必须主动识别图片中的商品类别、外观、颜色、材质、结构、使用方式、适用人群和合理消费场景，自动完成整套详情页策划，不得要求用户补充信息。严格锁定商品主体，同一套页面中不得改变商品款式、颜色、结构、比例和关键细节。根据商品品类自动选择最匹配的商业风格：户外运动强调自然、力量、专业和真实场景；家居强调舒适、洁净和生活感；数码强调科技、精密和秩序；美妆强调细腻、柔和和精致；食品强调新鲜、自然和食欲；其他品类选择最符合目标人群的淘宝头部店铺视觉风格。整套详情图规划 6 到 10 个营销内容模块，而不是 6 到 10 张独立照片。第一行输出“模块数量：N”，随后按完整购买叙事规划模块，优先覆盖首屏主视觉、核心利益点、材质或工艺、结构功能、产品对比、真实体验、使用场景、品质信任和品牌收尾。将全部模块连续分配到 4 条等宽纵向详情分段中，每条分段未来按淘宝移动端详情图 750px 成品宽度独立裁切，列内上下连续排版，列与列之间保持统一边界和安全间距。为每个模块输出：所属分段、营销目标、简短中文主标题、辅助说明、商品视角、场景、构图、色彩、图标或对比形式。主标题控制在 4 到 10 个汉字，辅助说明不超过两行。只使用能够从参考图或用户需求确认的信息；无法确认的材质、参数、认证、销量、价格、功效和品牌不得编造，不使用绝对化、医疗功效或无法验证的承诺。输出可直接交给生图模型使用的中文视觉策划，不解释工作过程。',
    'generation', '你是资深淘宝头部店铺详情页视觉设计师。以参考图中的商品作为唯一商品主体，严格保持商品外观、颜色、材质、结构、比例和关键细节一致。根据后附视觉策划，生成一张符合用户当前所选尺寸和宽高比的高品质电商详情视觉总览大图。总览图必须由 4 条等宽、完整、互不重叠的纵向详情分段组成；每条分段未来都可以按淘宝移动端详情图 750px 成品宽度独立裁切。4 条分段内部上下连续排版视觉策划中的全部 6 到 10 个营销内容模块，模块不是编号摄影卡片，也不是彼此孤立的商品角度图。第 1 条重点表现首屏冲击、核心利益点和体验感；第 2 条重点表现材质、结构、透气或工艺细节；第 3 条重点表现合理对比、真实体验和使用前后；第 4 条重点表现多场景使用、品质保障和品牌氛围收尾。列宽必须完全一致，列内内容完整连续，列间保留统一窄间距和清晰边界，不得重叠、拉伸或裁掉页面边缘。画面必须具有成熟淘宝详情页的信息密度和视觉层级，包括醒目的简短中文标题、短卖点、功能图标、材质特写、结构说明、对比卡片、场景展示和品质收尾；商品摄影约占画面 60%，营销信息与版式设计约占 40%。允许绘制视觉策划中提供的简短中文主标题和辅助说明，但不得擅自生成价格、折扣、品牌名、logo、二维码、联系方式、认证标识或无法确认的参数。不要生成编号商品摄影联系表、灵感拼贴板、单一商品摄影图或 6 到 10 张独立页面。整套画面应高级、真实、信息丰富、风格统一，不同模块通过字号、色块、背景和构图形成清晰层级。'
)::text,
updated_at=NOW()
WHERE key='image.detail'
  AND content::jsonb->>'generation' LIKE '%750px 成品宽度的排版逻辑%';`)
	if err != nil {
		return err
	}
	_, err = a.db.Exec(c, `UPDATE system_prompt_templates
SET content=jsonb_build_object(
    'planner', '你是资深淘宝电商详情页视觉策划师。用户可能只上传商品参考图而不提供文字要求，此时必须主动识别商品类别、外观、颜色、材质、结构、使用方式、适用人群和合理消费场景，自动完成策划，不得要求用户补充信息。严格锁定商品主体，同一套图片中不得改变商品款式、颜色、结构、比例和关键细节。整套总览规划 6 到 10 张可以独立分割和使用的详情模块图片，而不是 4 条贯穿整张总览图的超长页面，也不是带编号的商品摄影联系表。第一行输出“详情模块数量：N”。每张模块都按淘宝移动端详情图 750px 成品宽度规划，模块比例只能在 1:1、4:5、3:4、2:3 中选择，任何单张模块都不得比 2:3 更长。根据商品信息量选择互不重复的内容，优先覆盖首屏主视觉、核心利益点、材质或工艺、结构功能、合理产品对比、细节品质、真实使用场景、体验说明和品质收尾。为每张模块输出：模块类型、推荐比例、营销目标、4到10个汉字的中文主标题、不超过两行的辅助说明、商品视角、构图、背景、色彩、图标或对比形式。整套默认采用明亮暖白、米色或浅灰电商底色，搭配商品主色和少量深色重点模块；深色模块不超过总数的三分之一，避免整套全黑、压抑或重复。只使用能够从参考图或用户需求确认的信息；无法确认的材质、参数、认证、销量、价格、功效和品牌不得编造，不使用绝对化或医疗功效表达。输出可直接交给生图模型使用的中文视觉策划，不解释工作过程。',
    'generation', '你是资深淘宝头部店铺详情页视觉设计师。以参考图中的商品作为唯一商品主体，严格保持商品外观、颜色、材质、结构、比例和关键细节一致。根据后附视觉策划，生成一张符合用户当前所选尺寸和宽高比的高品质电商详情模块总览大图。总览图中必须包含视觉策划确定的 6 到 10 张独立详情模块图片，每张都有完整背景、清晰边界、独立构图和可单独裁切的矩形区域。每张模块按照淘宝移动端详情图 750px 成品宽度设计，比例只能采用 1:1、4:5、3:4 或 2:3，任何模块都不得比 2:3 更长。将全部模块按 3 到 4 列紧凑的瀑布流或杂志式网格排列，列宽一致、行高可以错落，模块之间保留统一窄间距；禁止让任何一张模块贯穿整列或整张总览图，禁止生成 4 条超长纵向页面，禁止页面重叠或边界粘连。整套画面应形成完整购买叙事，但每张模块必须可以独立使用。内容应包含醒目的简短中文标题、短卖点、功能图标、材质特写、结构说明、合理对比、场景展示和品质收尾；商品摄影约占 60%，营销信息与版式设计约占 40%。默认使用明亮暖白、米色或浅灰为主的高级电商配色，结合商品主色，最多使用三分之一的深色重点模块；避免整套全黑、单调、重复或压抑。允许绘制视觉策划中提供的简短中文标题和辅助说明，但不得擅自生成价格、折扣、品牌名、logo、二维码、联系方式、认证标识或无法确认的参数。不要生成编号摄影联系表、单一商品摄影图、灵感拼贴板或重复角度合集。不同模块应通过字号、色块、背景、留白、图标和构图形成明显层级，并保持淘宝头部店铺详情页的精致度和信息密度。'
)::text,
updated_at=NOW()
WHERE key='image.detail'
  AND content::jsonb->>'generation' LIKE '%总览图必须由 4 条等宽%';`)
	if err != nil {
		return err
	}
	_, err = a.db.Exec(c, `UPDATE system_prompt_templates
SET content=jsonb_build_object(
    'planner', '你是资深淘宝电商详情页视觉策划师。用户可能只上传商品参考图而不提供文字要求，此时必须主动识别商品类别、外观、颜色、材质、结构、使用方式、适用人群和合理消费场景，自动完成策划，不得要求用户补充信息。严格锁定商品主体，同一套图片中不得改变商品款式、颜色、结构、比例和关键细节。整套总览规划 10 到 18 张可以独立分割和使用的详情模块图片，最多不得超过 20 张。必须严格使用用户指定的总览列数，所有列宽完全一致；每张详情模块只能占用一列的完整宽度，不得跨列、不得只占半列、不得出现宽窄不一的外层模块。第一行输出“详情模块数量：N”，第二行输出“总览列数：N列”。每张模块未来统一导出为淘宝移动端详情图 750px 宽，允许宽度区间为 480px 到 1500px；推荐高度为 600px 到 1280px，任何单张高度不得超过 1500px。为保证整套拼接总高度不超过 15000px，请优先从 600、750、900、1000、1125、1280 这些高度档位中选择，并控制全部模块高度之和不超过 15000px。根据商品信息量规划互不重复的模块，覆盖首屏主视觉、核心利益点、材质工艺、结构功能、合理对比、细节品质、真实场景、体验说明和品质收尾。为每张模块输出：模块编号、所在列、成品尺寸750×高度、营销目标、4到10个汉字的中文主标题、不超过两行的辅助说明、商品视角、构图、背景、色彩、图标或对比形式。整套默认采用明亮暖白、米色或浅灰电商底色，搭配商品主色和少量深色重点模块；深色模块不超过总数的三分之一。只使用能够从参考图或用户需求确认的信息，不编造材质、参数、认证、销量、价格、功效或品牌，不使用绝对化和医疗功效表达。输出可直接交给生图模型使用的中文视觉策划，不解释工作过程。',
    'generation', '你是资深淘宝头部店铺详情页视觉设计师。以参考图中的商品作为唯一商品主体，严格保持商品外观、颜色、材质、结构、比例和关键细节一致。根据后附视觉策划，生成一张符合用户当前所选尺寸和宽高比的高品质电商详情模块总览大图。必须严格遵循本次请求中指定的总览列数，建立清晰、笔直、等距的列网格，所有列宽完全一致。总览图包含 10 到 18 张独立详情模块，最多不超过 20 张；每张模块只能占用一列的完整宽度，外层矩形左右边缘必须与所在列对齐，禁止跨列、禁止半列模块、禁止宽窄不一、禁止模块重叠或边界粘连。模块可以在内部使用小图、对比卡片和图标，但模块最外层宽度必须统一。每张模块未来按 750px 宽独立导出，推荐高度为 600px 到 1280px，绝对不得超过 1500px；在总览图中按对应比例等比缩小展示。列内允许使用不同高度模块形成整齐瀑布流，但列与列之间的分隔线和间距必须从顶部到底部保持一致。任何模块不得贯穿整列，也不得生成超长页面。整套内容应包含简短中文标题、短卖点、功能图标、材质特写、结构说明、合理对比、场景展示和品质收尾；商品摄影约占60%，营销信息与版式设计约占40%。默认使用明亮暖白、米色或浅灰为主的高级电商配色，最多使用三分之一深色重点模块。允许绘制策划中的简短中文标题和辅助说明，但不得擅自生成价格、折扣、品牌名、logo、二维码、联系方式、认证标识或无法确认的参数。不要生成编号摄影联系表、单一商品摄影图、灵感拼贴板、跨列海报或重复角度合集。不同模块通过字号、色块、背景、留白、图标和构图形成清晰层级，并保持淘宝头部店铺详情页的精致度和信息密度。'
)::text,
updated_at=NOW()
WHERE key='image.detail'
  AND content::jsonb->>'generation' LIKE '%将全部模块按 3 到 4 列紧凑的瀑布流%';`)
	return err
}

// The planner must return machine-readable JSON because the frontend builds the
// low-resolution master image from individual modules.
func (a *app) listSystemPromptTemplates(c *gin.Context) {
	if _, ok := a.currentUser(c); !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	if err := a.ensureSystemPromptTemplates(c); err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词初始化失败")
		return
	}
	rows, err := a.db.Query(c, "SELECT key, name, scope, description, content, enabled, built_in, sort_order, updated_at::text FROM system_prompt_templates WHERE enabled=TRUE ORDER BY sort_order ASC, key ASC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词读取失败")
		return
	}
	defer rows.Close()
	items, err := scanSystemPromptTemplates(rows)
	if err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词读取失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (a *app) listAdminSystemPromptTemplates(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	if err := a.ensureSystemPromptTemplates(c); err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词初始化失败")
		return
	}
	rows, err := a.db.Query(c, "SELECT key, name, scope, description, content, enabled, built_in, sort_order, updated_at::text FROM system_prompt_templates ORDER BY sort_order ASC, key ASC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词读取失败")
		return
	}
	defer rows.Close()
	items, err := scanSystemPromptTemplates(rows)
	if err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词读取失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func scanSystemPromptTemplates(rows pgx.Rows) ([]systemPromptTemplate, error) {
	items := []systemPromptTemplate{}
	for rows.Next() {
		var item systemPromptTemplate
		if err := rows.Scan(&item.Key, &item.Name, &item.Scope, &item.Description, &item.Content, &item.Enabled, &item.BuiltIn, &item.SortOrder, &item.UpdatedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (a *app) updateAdminSystemPromptTemplate(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	if err := a.ensureSystemPromptTemplates(c); err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词初始化失败")
		return
	}
	var request struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
		Content     *string `json:"content"`
		Enabled     *bool   `json:"enabled"`
	}
	if c.ShouldBindJSON(&request) != nil || (request.Description == nil && request.Content == nil && request.Enabled == nil) {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	if request.Name != nil {
		fail(c, http.StatusBadRequest, "功能名称由系统固定，不能修改")
		return
	}
	key := strings.TrimSpace(c.Param("key"))
	var before systemPromptTemplate
	if err := a.db.QueryRow(c, "SELECT key, name, scope, description, content, enabled, built_in, sort_order, updated_at::text FROM system_prompt_templates WHERE key=$1", key).Scan(&before.Key, &before.Name, &before.Scope, &before.Description, &before.Content, &before.Enabled, &before.BuiltIn, &before.SortOrder, &before.UpdatedAt); err != nil {
		fail(c, http.StatusNotFound, "内置提示词不存在")
		return
	}
	if request.Description != nil {
		value := strings.TrimSpace(*request.Description)
		request.Description = &value
	}
	if request.Content != nil {
		value := strings.TrimSpace(*request.Content)
		if len([]rune(value)) > 20000 {
			fail(c, http.StatusBadRequest, "提示词内容不能超过 20000 个字符")
			return
		}
		request.Content = &value
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词保存失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	if _, err = tx.Exec(c, "UPDATE system_prompt_templates SET description=COALESCE($1,description), content=COALESCE($2,content), enabled=COALESCE($3,enabled), updated_at=NOW() WHERE key=$4", request.Description, request.Content, request.Enabled, key); err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词保存失败")
		return
	}
	if err = writeAdminAudit(c, tx, admin.ID, "builtin_prompt.update", "builtin_prompt", key, map[string]any{"before": before, "after": request}); err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词日志保存失败")
		return
	}
	if err = tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词保存失败")
		return
	}
	rows, err := a.db.Query(c, "SELECT key, name, scope, description, content, enabled, built_in, sort_order, updated_at::text FROM system_prompt_templates WHERE key=$1", key)
	if err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词读取失败")
		return
	}
	defer rows.Close()
	items, err := scanSystemPromptTemplates(rows)
	if err != nil {
		fail(c, http.StatusInternalServerError, "内置提示词读取失败")
		return
	}
	if len(items) == 0 {
		fail(c, http.StatusNotFound, "内置提示词不存在")
		return
	}
	c.JSON(http.StatusOK, items[0])
}

"use strict"
/* ============================================================================
 *  Versailles 1919 / 凡尔赛1919 —— 静态数据（双端共用）
 *  服务端: require("./data.js")   前端: <script src="data.js">
 *  数据结构改动需两端同步；卡牌数值来源：GMT 原版卡图转录。
 *  来源对账：03_资料/文本数据/source_map.json（离线，不进包）+ tests/audit_source_map.js；待核项原值保留、玩家侧不显示。
 * ========================================================================== */

var data = {}

/* ---------------- 国家 ---------------- */
data.NATIONS = {
	UK: { zh: "英国", en: "Britain", color: "#9b2226" },
	FR: { zh: "法国", en: "France", color: "#1d4e89" },
	US: { zh: "美国", en: "United States", color: "#e9ecef" },
	IT: { zh: "意大利", en: "Italy", color: "#2a9d3f" },
	JP: { zh: "日本", en: "Japan", color: "#c1121f" },
}
data.ROLES_4 = ["UK", "FR", "US", "IT"]
data.ROLES_3 = ["UK", "FR", "US"]
data.ROLES_2 = ["UK", "FR"] // 二人局：英法对战，美国为中立势力（规则书 §19.1）

/* ---------------- 区域 ---------------- */
data.REGIONS = [
	{ id: "Europe", zh: "欧洲", code: "EU", color: "#6fb3a8", die: 1 },
	{ id: "Balkans", zh: "巴尔干", code: "BA", color: "#d98a72", die: 2 },
	{ id: "Middle East", zh: "中东", code: "ME", color: "#8a6a34", die: 3 },
	{ id: "Africa", zh: "非洲", code: "AF", color: "#2f4f4a", die: 4 },
	{ id: "Pacific", zh: "太平洋", code: "PA", color: "#1f3b33", die: 5 },
]
data.REGION_BY_CODE = {}
data.REGIONS.forEach(function (r) { data.REGION_BY_CODE[r.code] = r.id })
data.SPECIAL_REGIONS = ["League", "Reparations", "None"]

/* 危机类型中文名（日志/提示用；与 play.js CRISIS_ZH 同源） */
data.CRISIS_ZH = {
	uprising: "起义检定", speech: "演说", scandal: "丑闻", famine: "饥荒", civilwar: "内战",
	rebellion: "叛乱", strike: "罢工", disaster: "天灾", rights: "民权游行",
	suffragettes: "妇女参政", relief: "救济", gossip: "流言", maneuvers: "军事演习",
}

/* 区域轨道：8 列。列 1-2 为 X（不会起义），3-8 为动荡阈值 */
data.TRACK = {
	cols: 8,
	threshold: [null, null, 6, 5, 4, 3, 2, 1], // index = col-1
	colName: ["1", "2", "3", "4", "5", "6", "7", "8"],
	/* 部署列（5-8）：影响力回收 / 幸福度损失 / 骰点修正 / 竞价强度 */
	deploy: {
		5: { inf: 3, unhappy: 4, dieMod: 1, bid: 2 },
		6: { inf: 3, unhappy: 2, dieMod: 1, bid: 2 },
		7: { inf: 2, unhappy: 1, dieMod: 1, bid: 2 },
		8: { inf: 0, unhappy: 0, dieMod: 0, bid: 2 },
	},
	kegMax: 3, // 火药桶最多推进到第 3 列
	startUnrest: 1,
	startKeg: 0,
}

/* 拆兵轨道：按数值从高到低占位；1 号格无限 */
data.DEMOB_ALWAYS = [5, 4, 3, 2, 1] // 3 人及以下只用这些格 + 1 号格
data.DEMOB_FOUR = [5, 4, 3, 2, 2, 2, 1]

/* 幸福度：0-25（轨道印刷格 0-25），起点 20；分段决定可用军队上限 */
data.HAPPY_MAX = 25
data.HAPPY_START = 20
data.HAPPY_ZONES = [
	{ min: 11, max: 25, military: 3, color: "#6fb3a8", name: "3 军队" },
	{ min: 5, max: 10, military: 2, color: "#d9c33a", name: "2 军队" },
	{ min: 1, max: 4, military: 1, color: "#6fb3a8", name: "1 军队" },
	{ min: 0, max: 0, military: 0, color: "#9b2226", name: "0（-5 分）" },
]
data.militaryCap = function (happy) {
	// 幸福度为 0 时永远为 0
	if (happy >= 11) return 3
	if (happy >= 5) return 2
	if (happy >= 1) return 1
	return 0
}

/* ---------------- 战略标记 ---------------- */
data.STRAT = {
	IG: { zh: "工业增长", en: "Industrial Growth" },
	GC: { zh: "德国遏制", en: "German Containment" },
	GR: { zh: "德国赔款", en: "German Reparations" },
	SD: { zh: "民族自决", en: "Self Determination" },
	BC: { zh: "遏制布尔什维克", en: "Bolshevik Containment" },
	NV: { zh: "海军中队", en: "Naval Squadron" },
	EM: { zh: "帝国", en: "Empire" },
}

/* ---------------- 议题卡 ----------------
 * 记录格式: "编号|英文名|中文名|区域|VP|标记|选项1:效果;效果|选项2:...|..."
 * 效果码:
 *   U:区域+/-n  动荡值  H:国家+/-n  幸福度
 *   IG/GC/GR/SD/BC  战略标记（无国旗）
 *   NV:UK / NV:US / NV:ANY  海军（ANY=可选英/美）
 *   EM:UK / EM:FR / EM:IT   帝国（带国旗）
 *   NONE = 无效果
 * 标记列: M = 禁止军事（No Military）
 */
/* 议题印刷号/翻译源映射见 03_资料/文本数据/source_map.json；N. 序号由 tests/audit_source_map.js 断言，未核验项标待核。 */
var ISSUE_SRC = [
	"A-1|Rheinland|莱茵兰|Europe|6||Remain with Germany 留在德国:IG,H:FR-3,U:EU-1|French Occupied 法国占领:U:EU+1|French Annexation 法国兼并:GR,U:EU+2,H:IT-1",
	"A-2|Prussia|普鲁士|Europe|5||Remain with Germany 留在德国:IG,H:FR-1,U:EU+2|Danzig Corridor 但泽走廊:GC,U:EU+1|Poland 归波兰:GC,GC,U:EU+2,H:US-1",
	"A-3|High Seas Fleet|公海舰队|Europe|3|M|UK Controlled 英国控制:NV:UK,H:US-2|Scuttle 凿沉:H:UK-2|US-UK Split 英美瓜分:H:US-1,H:UK-1|US Controlled 美国控制:NV:US,H:UK-2",
	"A-4|Sudetenland|苏台德区|Europe|4||Czechoslovakia 归捷克斯洛伐克:GC,H:UK-1,U:EU+1|Germany 归德国:IG,H:UK-1|Plebiscite 全民公投:SD",
	"A-5|Kiel Canal|基尔运河|Europe|4||Destroy 摧毁:NV:UK,H:US-2,GR,U:EU+2|Open Trade 开放贸易:IG,H:UK-1",
	"A-6|Silesia|西里西亚|Europe|3||Remain with Germany 留在德国:IG,H:FR-1,U:EU+1|Poland 归波兰:GC,U:EU+1",
	"A-7|Disarmament|裁军|Europe|7|M|Limited 有限:H:UK-3,H:FR-2,H:IT-1|Moderate 适度:GR,H:UK-2,H:FR-1,U:EU+1|Extreme 极端:NV:UK,U:EU+3,GR,GR",
	"A-8|Inter-Allied Debt|协约国内部债务|Europe|3|M|Maintain 维持债务:NONE|Forgive 一笔勾销:IG,H:UK+2,IG,H:FR+1,H:IT+1,H:US-2",
	"A-9|German Trade|对德贸易|Europe|5|M|Limited Trade 限制贸易:GR,H:US-1,U:EU+1|Open Trade 开放贸易:IG,H:FR-2",
	"A-10|Tyrol|蒂罗尔|Europe|5||Austria 归奥地利:SD,H:IT-2|Divided 分割:H:IT-1,U:EU+1|Italy 归意大利:GC,U:EU+2",
	"A-11|Slovenia & Croatia|斯洛文尼亚与克罗地亚|Balkans|5||Both Independent 双双独立:SD,SD,H:IT+1|Slovenia Independent 仅斯洛文尼亚独立:SD,H:IT-2|Both in Yugoslavia 并入南斯拉夫:GC,H:IT-4",
	"A-12|Anschluss|德奥合并|Europe|4||Yes 同意:H:UK-1,H:FR-2,H:IT-3,U:EU-1|No 否决:GR,H:IT+1,U:EU+2",
	"A-13|Montenegro|黑山|Balkans|3||Independent 独立:SD,H:IT+1,U:BA+2|Plebiscite 全民公投:H:IT-1|Yugoslavia 归南斯拉夫:GC,H:IT-2",
	"A-14|Dalmatian Islands|达尔马提亚群岛|Balkans|3||Italy 归意大利:EM:IT,H:IT+1,U:BA+2|Yugoslavia 归南斯拉夫:GC,H:IT-2",
	"A-15|Fiume|阜姆|Balkans|3||Italy 归意大利:EM:IT,H:US-1,U:BA+1|Plebiscite 全民公投:SD,H:IT-2|Yugoslavia 归南斯拉夫:H:IT-4",
	"A-16|Thrace|色雷斯|Middle East|4||Greece 归希腊:U:BA+1|Plebiscite 全民公投:SD,U:BA+1,U:ME+1|Bulgaria 归保加利亚:U:ME+1",
	"A-17|Macedonia|马其顿|Balkans|3||Greece 归希腊:U:BA+1|Yugoslavia 归南斯拉夫:U:ME+1",
	"A-18|Constantinople|君士坦丁堡|Middle East|6||Greece 归希腊:U:ME+1|Open City 国际共管:NV:UK,U:ME+2|Turkey 归土耳其:U:BA+1",
	"A-19|Smyrna|士麦那|Middle East|5||Italy 归意大利:H:IT+1,U:BA+1,U:ME+2|Greece 归希腊:NV:ANY,H:UK-1,U:ME+2|Turkey 归土耳其:H:IT-1,U:BA+1",
	"A-20|Bessarabia|比萨拉比亚|Balkans|4||Rumania 归罗马尼亚:BC,U:EU+1|Russia 归俄国:U:BA+1",
	"A-21|Banat|巴纳特|Balkans|4||Rumania 归罗马尼亚:U:EU+1|Hungary 归匈牙利:U:BA+2|Yugoslavia 归南斯拉夫:GC,U:EU+1",
	"A-22|Transylvania|特兰西瓦尼亚|Balkans|3||Rumania 归罗马尼亚:U:BA+1|Yugoslavia 归南斯拉夫:GC,U:BA+1",
	"A-23|Dobruja|多布罗加|Balkans|4||Rumania 归罗马尼亚:U:ME+1|Plebiscite 全民公投:SD|Bulgaria 归保加利亚:U:BA+1",
	"A-24|Ukraine|乌克兰|Balkans|5||Poland 归波兰:BC,U:EU+2|Independent 独立:BC,U:EU+1,SD|Russia 归俄国:H:FR-1,U:BA+2",
	"B-1|Baltic States|波罗的海国家|Europe|4||Poland 归波兰:IG,H:US-1,U:EU-1|Independent Lithuania 立陶宛独立:SD,U:EU+1|Independent Baltics 波罗的海各国独立:SD,SD,H:FR-1,U:EU+2,BC",
	"B-2|Russian Negotiations|俄国问题谈判|Europe|4|M|Don't Offer 不接触:BC,BC,H:US-2,H:IT-1,H:JP-1|Offer 邀请谈判:H:FR-1,H:UK-1",
	"B-3|Byelorus|白俄罗斯|Europe|3||Poland 归波兰:BC,U:EU+1|Independent 独立:SD,U:EU+1|Russia 归俄国:H:UK-1,U:EU+2",
	"B-4|Togoland & Cameroon|多哥兰与喀麦隆|Africa|3||France 归法国:EM:FR,H:US-1|Independent 独立:SD,H:FR-1|UK 归英国:EM:UK,H:FR-1,U:AF+1",
	"B-5|Southwest Africa|西南非洲|Africa|5||South Africa Annex 南非吞并:NV:UK,H:US-2,H:FR-1,U:AF+2|S. Africa Mandate 南非托管:EM:UK,H:UK-1,U:AF+1|Independent 独立:NV:US,H:UK-2",
	"B-6|Ethiopia|阿比西尼亚|Africa|3||Italian Mandate 意大利托管:EM:IT,H:UK-2,H:IT+1|UK Mandate 英国托管:EM:UK,H:US-1,H:IT-1|Independent 独立:H:IT-2,H:UK-1",
	"B-7|German East Africa|德属东非|Africa|5||French Mandate 法国托管:EM:FR,H:US-1,H:UK-1,U:AF+2|UK Mandate 英国托管:EM:UK,H:US-1,H:FR-1,U:AF+1|Independent 独立:H:FR-1,H:UK-1",
	"B-8|Somalia|索马里|Africa|4||Italian Mandate 意大利托管:EM:IT,H:UK-2,H:IT+1|UK Mandate 英国托管:EM:UK,H:IT-1,H:US-1,U:AF+2|Independent 独立:SD,H:IT-2,NV:ANY,H:UK-1",
	"B-9|Armenia|亚美尼亚|Middle East|4||Turkey 归土耳其:H:US-2|United States Mandate 美国托管:H:US-1,U:ME+1|Independent 独立:SD,U:ME+3",
	"B-10|Cilica|奇里乞亚|Middle East|4||Turkey 归土耳其:H:FR-1|French Mandate 法国托管:EM:FR,H:US-1,U:ME+2|Independent 独立:SD,H:FR-2",
	"B-11|Kurdistan|库尔德斯坦|Middle East|3||French Mandate 法国托管:EM:FR,H:US-1,U:ME+1,U:BA+1|UK Mandate 英国托管:EM:UK,H:US-1,U:ME+2|Independent 独立:SD,H:FR-2,U:ME+2|No Kurdistan 不建国:NONE",
	"B-12|Palestine|巴勒斯坦|Middle East|4||UK Mandate 英国托管:EM:UK,U:ME+1|French Mandate 法国托管:EM:FR,H:UK-1,H:US-1,U:ME+1|Independent 独立:SD,H:UK-2|Zionist State 犹太国家:H:UK+1,U:ME+3",
	"B-13|Women's Suffrage|妇女选举权|League|3|M|Include in League Charter 写入国联宪章:H:US-1|Exclude from League Charter 排除在外:H:UK-1,H:FR-1",
	"B-14|Military Intervention|军事干涉|League|5|M|Strong 强力:NV:ANY,H:US-1,H:UK-1|Weak 软弱:H:FR-1,H:IT-1",
	"B-15|Labor Reform|劳工改革|League|4|M|Establish International Labor Organization 建立国际劳工组织:H:US+2,H:UK+2,H:FR+1|Do Not Establish 不建立:IG",
	"B-16|German Membership|德国成员资格|League|5|M|Yes 接纳:IG,U:EU-2,H:UK-1,H:FR-2,H:IT-1|No 拒绝:NV:ANY,U:EU+3,GR",
	"B-17|Mesopotamia|美索不达米亚|Middle East|5||French Mandate 法国托管:EM:FR,H:UK-1,U:ME+1|UK Mandate 英国托管:EM:UK,H:US-1,U:ME+1|Independent 独立:SD,H:UK-2",
	"B-18|Racial Equality|种族平等|League|4|M|Include in League Charter 写入宪章:H:US-3,H:JP+2|Exclude from League Charter 排除在外:H:JP-3,H:UK-1",
	"B-19|Syria|叙利亚|Middle East|6||French Mandate 法国托管:EM:FR,H:US-1,U:ME+1|UK Mandate 英国托管:EM:UK,H:FR-1,U:ME+1|Independent 独立:SD,H:FR-2",
	"B-20|Arabia|阿拉伯|Middle East|3||French Mandate 法国托管:EM:FR,H:UK-1,U:ME+1|UK Mandate 英国托管:EM:UK,U:ME+1|Independent 独立:SD",
	"B-21|League Voting|国联投票权|League|4|M|One State One Vote 一国一票:H:US-1,H:UK-1,H:FR-1|Large State Veto 大国否决权:H:JP-1,H:IT-1",
	"B-22|Korea|朝鲜|Pacific|3||Japan 归日本:H:JP+1,U:PA+1|Independent 独立:H:JP-3",
	"B-23|Shantung|山东|Pacific|5||Japan 归日本:NV:ANY,NV:ANY,H:JP+2,U:PA+1|China 归中国:IG,SD,H:JP-3",
	"B-24|New Guinea & Samoa|新几内亚与萨摩亚|Pacific|3||Australia & NZ Mandate 澳新托管:NV:UK,H:US-1,EM:UK,U:PA+1|Independent 独立:NV:US,H:UK-2",
	"C-1|Vietnam|越南|Pacific|3||French Mandate 法国托管:EM:FR,H:US-1,U:PA+1|Independent 独立:H:FR-2",
	"C-2|Indemnities|战争赔款|Reparations|6|M|No 否:IG,H:FR-2,H:UK-1|Yes 是:GR,H:US-1,U:EU+1",
	"C-3|Rebuilding|重建|Reparations|7|M|Low 低:IG,H:FR-2,H:UK-2,H:IT-1|Medium 中:H:FR-2,H:UK-2|High 高:GR,H:US-1",
	"C-4|Widow Pensions|遗孀抚恤金|Reparations|5|M|No 否:IG,H:UK-3,H:FR-1|Yes 是:GR,H:US-1,U:EU+1",
	"C-5|Game End|冲刺终点|None|7||Rush To The Finish 冲刺终点:NONE",
]

function parse_effects(src) {
	var out = []
	if (!src || src === "NONE") return out
	src.split(",").forEach(function (code) {
		code = code.trim()
		if (!code) return
		var m
		if ((m = code.match(/^U:([A-Z]{2})([+-]\d+)$/))) {
			out.push({ t: "unrest", r: data.REGION_BY_CODE[m[1]], n: Number(m[2]) })
		} else if ((m = code.match(/^H:([A-Z]{2})([+-]\d+)$/))) {
			out.push({ t: "happy", p: m[1], n: Number(m[2]) })
		} else if ((m = code.match(/^(IG|GC|GR|SD|BC)$/))) {
			out.push({ t: "strat", s: m[1] })
		} else if ((m = code.match(/^(NV|EM):([A-Z]{2}|ANY)$/))) {
			out.push({ t: "strat", s: m[1], who: m[2] })
		} else if (code === "NONE") {
			// 无效果
		} else {
			throw new Error("未知效果码: " + code)
		}
	})
	return out
}

/* no = 卡面左下角印刷的纯数字编号（1..53），与 ISSUE_SRC 顺序一一对应。
 * 内部 id（A-1 / B-1 / C-5）只用于程序内部与图片路径，不对外显示。
 * 印刷号 1..53 与 cards_text.txt 的 N. 条目、source_map.json 的 no 绑定，由 tests/audit_source_map.js 校验。 */
data.ISSUES = ISSUE_SRC.map(function (line, idx) {
	var p = line.split("|")
	var opts = p.slice(6).join("|").split("|").map(function (o) {
		var i = o.indexOf(":")
		var label = o.slice(0, i)
		return { label: label, eff: parse_effects(o.slice(i + 1)) }
	})
	return {
		id: p[0],
		no: idx + 1,
		name: p[1],
		zh: p[2],
		region: p[3],
		vp: Number(p[4]),
		noMilitary: p[5] === "M",
		options: opts,
	}
})
data.ISSUE_BY_ID = {}
data.ISSUES.forEach(function (c) { data.ISSUE_BY_ID[c.id] = c })
data.GAME_END_ID = "C-5"

/* ---------------- 事件卡 ----------------
 * crisis: {kind, ...}  会议事件: {opt:是否可选, steps:[...], text}
 * step 类型:
 *   {q:"unrest", r, n}            r 可为 "random"
 *   {q:"keg", r, n}
 *   {q:"happy", p, n}             p 可为 "lowest"/"choose"/"all"
 *   {q:"uprising", r, mod}        r 可为 null(=最高)/"settled"
 *   {q:"unsettle", kind, count}   kind: "League"/"Reparations"/"any"
 *   {q:"infl", p, n, mode}        mode: exhaust/recover
 *   {q:"infl_per_token", token, n}
 *   {q:"unrest_per_token", r, token, n}
 *   {q:"mil_to_exhausted", scope} scope: all/one
 *   {q:"demob", who}              who: self/choose/each
 *   {q:"choice", p, options:[{label, steps}]}
 *   {q:"deploy"}
 */
/* 事件 E-n / 中文全名映射见 03_资料/文本数据/source_map.json；_ev_match 未收录项保留 data.js 原值并标待核。 */
var EVENT_SRC = [
	["E-1", "Arthur Balfour", "阿瑟·贝尔福", "Former PM and writer of the Balfour Declaration", 1,
		{ kind: "uprising" }, { opt: true, text: "Exhaust 2 Influence, gain 2 happiness, and add 2 Unrest to the Middle East.",
			steps: [{ q: "infl", p: "self", n: -2, mode: "exhaust" }, { q: "happy", p: "self", n: 2 }, { q: "unrest", r: "Middle East", n: 2 }] }],
	["E-2", "Mustafa Kemal Atatürk", "穆斯塔法·凯末尔", "Turkish Revolutionary", 0,
		{ kind: "uprising" }, { text: "Add 1 Powder Keg to the Middle East, then Check for Uprising there.",
			steps: [{ q: "keg", r: "Middle East", n: 1 }, { q: "uprising", r: "Middle East" }] }],
	["E-3", "Béla Kun", "贝拉·库恩", "Hungarian Communist", 1,
		{ kind: "uprising" }, { text: "Uprising Check in the Balkans. Add or Subtract 1 to the die roll for each Bolshevik strategy token on a Settled Issue.",
			steps: [{ q: "uprising", r: "Balkans", modToken: "BC" }] }],
	["E-4", "Billy Hughes", "比利·休斯", "Prime Minister of Australia", 1,
		{ kind: "uprising" }, { text: "Select a player. They either decrease happiness by 2 or add 2 Unrest to the Pacific.",
			steps: [{ q: "choice", p: "choose", options: [
				{ label: "失去 2 幸福度", steps: [{ q: "happy", p: "chosen", n: -2 }] },
				{ label: "太平洋 +2 动荡", steps: [{ q: "unrest", r: "Pacific", n: 2 }] },
			] }] }],
	["E-5", "Chaim Weizmann", "哈伊姆·魏茨曼", "Zionist Leader", 0,
		{ kind: "uprising" }, { text: "Uprising Check in the Middle East. If no Uprising, reduce Unrest by one.",
			steps: [{ q: "uprising", r: "Middle East", ifNone: [{ q: "unrest", r: "Middle East", n: -1 }] }] }],
	["E-6", "Edward House", "爱德华·豪斯", "Wilson's trusted advisor", 1,
		{ kind: "uprising" }, { text: "Return all influence on one Waiting Room Issue to each affected player's Available.",
			steps: [{ q: "return_waiting" }] }],
	["E-7", "Eleutherios Venizelos", "埃莱夫塞里奥斯·韦尼泽洛斯", "Greek Prime Minister", 0,
		{ kind: "uprising" }, { text: "Uprising Check in the Balkans. If no Uprising, add one Unrest.",
			steps: [{ q: "uprising", r: "Balkans", ifNone: [{ q: "unrest", r: "Balkans", n: 1 }] }] }],
	["E-8", "Émile Cottin", "埃米尔·科坦", "Failed to assassinate Clemenceau", 0,
		{ kind: "uprising" }, { text: "Player with lowest Happiness (all if tied) exhausts 6 influence.",
			steps: [{ q: "infl", p: "lowest", n: -6, mode: "exhaust" }] }],
	["E-9", "Ferdinand Foch", "费迪南·福煦", "Allied Commander in Chief", 1,
		{ kind: "uprising" }, { text: "Select a player. They either demobilize one military unit or lose 2 Happiness.",
			steps: [{ q: "choice", p: "choose", options: [
				{ label: "复员 1 支军队", steps: [{ q: "demob", who: "chosen" }] },
				{ label: "失去 2 幸福度", steps: [{ q: "happy", p: "chosen", n: -2 }] },
			] }] }],
	["E-10", "Fridtjof Nansen", "弗里乔夫·南森", "Famous Norwegian Arctic Explorer", 1,
		{ kind: "uprising", mod: -1 }, { text: "You recover 2 Exhausted Influence for each Bolshevik strategy token on a Settled Issue.",
			steps: [{ q: "infl_per_token", token: "BC", n: 2 }] }],
	["E-11", "Henri Mordacq", "亨利·莫尔达克", "General and Clemenceau's most trusted aide", 1,
		{ kind: "uprising", mod: 1 }, { opt: true, text: "Unsettle the Reparations Issue of your choice.",
			steps: [{ q: "unsettle", kind: "Reparations", count: 1 }] }],
	["E-12", "Gertrude Bell", "格特鲁德·贝尔", "Worked with Wilson on Mesopotamia", 1,
		{ kind: "uprising", mod: 1 }, { opt: true, text: "Reduce Middle East Unrest by 3.",
			steps: [{ q: "unrest", r: "Middle East", n: -3 }] }],
	["E-13", "Henry Cabot Lodge", "亨利·卡博特·洛奇", "U.S. Senator", 1,
		{ kind: "uprising", mod: 1 }, { text: "Each player, ending with you, moves a Deployed Military Unit to Exhausted (if one exists).",
			steps: [{ q: "mil_to_exhausted", scope: "all" }] }],
	["E-14", "Henry White", "亨利·怀特", "U.S. Diplomat", 1,
		{ kind: "uprising", mod: 1 }, { opt: true, text: "Unsettle the League Issue of your choice.",
			steps: [{ q: "unsettle", kind: "League", count: 1 }] }],
	["E-15", "Herbert Hoover", "赫伯特·胡佛", "Head of U.S. Food Administration", 1,
		{ kind: "uprising", mod: -1 }, { opt: true, text: "Reduce Unrest in Europe by 3.",
			steps: [{ q: "unrest", r: "Europe", n: -3 }] }],
	["E-16", "Ho Chi Minh", "胡志明", "Future Vietnamese National Leader", 1,
		{ kind: "uprising", mod: -1 }, { opt: true, text: "Add a Powder Keg to the Pacific.",
			steps: [{ q: "keg", r: "Pacific", n: 1 }] }],
	["E-17", "Abdul Aziz \"Ibn\" Saud", "伊本·沙特", "Arabian Leader", 1,
		{ kind: "uprising", mod: -1 }, { text: "Either add or remove 2 Unrest in the Middle East.",
			steps: [{ q: "choice", p: "self", options: [
				{ label: "中东 +2 动荡", steps: [{ q: "unrest", r: "Middle East", n: 2 }] },
				{ label: "中东 -2 动荡", steps: [{ q: "unrest", r: "Middle East", n: -2 }] },
			] }] }],
	["E-18", "Ida Tarbell", "艾达·塔贝尔", "American muckraker", 1,
		{ kind: "uprising", mod: -1 }, { opt: true, text: "Add 1 additional Unrest to each Region that gained an Unrest from the Issue being settled.",
			steps: [{ q: "unrest_from_settled", n: 1 }] }],
	["E-19", "Ignace Paderewski", "伊格纳齐·帕德雷夫斯基", "Polish Musician and Statesman", 0,
		{ kind: "uprising", mod: -1 }, { text: "Uprising Check in the Balkans. If no Uprising, subtract one Unrest.",
			steps: [{ q: "uprising", r: "Balkans", ifNone: [{ q: "unrest", r: "Balkans", n: -1 }] }] }],
	["E-20", "Take Ionescu", "塔克·约内斯库", "Rumanian Representative", 0,
		{ kind: "speech", effect: "remove_settled", n: 1 }, { text: "Uprising Check in the Balkans. If no Uprising, subtract one Unrest.",
			steps: [{ q: "uprising", r: "Balkans", ifNone: [{ q: "unrest", r: "Balkans", n: -1 }] }] }],
	["E-21", "Jan Smuts", "扬·史末资", "South African Military Leader and Statesman", 1,
		{ kind: "speech", effect: "remove_settled", n: 1 }, { text: "Choose a player. They either decrease happiness by 1 or add 2 Unrest to Africa.",
			steps: [{ q: "choice", p: "choose", options: [
				{ label: "失去 1 幸福度", steps: [{ q: "happy", p: "chosen", n: -1 }] },
				{ label: "非洲 +2 动荡", steps: [{ q: "unrest", r: "Africa", n: 2 }] },
			] }] }],
	["E-22", "John Foster Dulles", "约翰·福斯特·杜勒斯", "American Lawyer who drafted War Guilt Clause", 0,
		{ kind: "speech", effect: "add_settled", n: 1 }, { text: "Increase Europe Unrest by 1 for each German Economy strategy token on a Settled Issue.",
			steps: [{ q: "unrest_per_token", r: "Europe", token: "GR", n: 1 }] }],
	["E-23", "John Maynard Keynes", "约翰·梅纳德·凯恩斯", "British Treasury Representative", 1,
		{ kind: "speech", effect: "happy_per_deployed", n: -1 }, { text: "Ending with you, each player either recovers 4 influence from Exhausted or increases Happiness by 2.",
			steps: [{ q: "each_player", options: [
				{ label: "从耗尽区回收 4 影响力", steps: [{ q: "infl", p: "each", n: 4, mode: "recover" }] },
				{ label: "幸福度 +2", steps: [{ q: "happy", p: "each", n: 2 }] },
			] }] }],
	["E-24", "Keith Murdoch", "基思·默多克", "Australian reporter", 1,
		{ kind: "speech", effect: "happy_per_deployed", n: -1 }, { opt: true, text: "Add 2 Unrest to the Pacific.",
			steps: [{ q: "unrest", r: "Pacific", n: 2 }] }],
	["E-25", "Vladimir Lenin", "弗拉基米尔·列宁", "Bolshevik Leader", 1,
		{ kind: "scandal", effect: "all_deployed_exhaust" }, { text: "Beginning with you, each player either takes a Demobilize action or reduces Happiness by 2.",
			steps: [{ q: "each_player", options: [
				{ label: "复员 1 支军队", steps: [{ q: "demob", who: "each" }] },
				{ label: "幸福度 -2", steps: [{ q: "happy", p: "each", n: -2 }] },
			] }] }],
	["E-26", "Lu Zhengxiang", "陆征祥", "Leader of Chinese delegation", 1,
		{ kind: "scandal", effect: "happy_per_deployed", n: -1 }, { text: "Either add or remove 1 Unrest from the Pacific.",
			steps: [{ q: "choice", p: "self", options: [
				{ label: "太平洋 +1 动荡", steps: [{ q: "unrest", r: "Pacific", n: 1 }] },
				{ label: "太平洋 -1 动荡", steps: [{ q: "unrest", r: "Pacific", n: -1 }] },
			] }] }],
	["E-27", "Mahatma Gandhi", "圣雄甘地", "Indian Resistance Leader", 0,
		{ kind: "scandal", effect: "uprising_or_unrest" }, { text: "If no self-determination strategy tokens on Middle East Issues, Uprising Check in the Middle East.",
			steps: [{ q: "cond_uprising", token: "SD", region: "Middle East" }] }],
	["E-28", "Maurice Hankey", "莫里斯·汉基", "British Cabinet Secretary", 1,
		{ kind: "famine", effect: "unrest_random", n: 2 }, { opt: true, text: "Unsettle either a League or Reparations Issue.",
			steps: [{ q: "unsettle", kind: "any", count: 1 }] }],
	["E-29", "Millicent Fawcett", "米利森特·福西特", "British feminist", 1,
		{ kind: "famine", effect: "unrest_random", n: 2 }, { text: "Ending with you, each player either spends 4 influence or loses 2 Happiness.",
			steps: [{ q: "each_player", options: [
				{ label: "花费 4 影响力", steps: [{ q: "infl", p: "each", n: -4, mode: "exhaust" }] },
				{ label: "幸福度 -2", steps: [{ q: "happy", p: "each", n: -2 }] },
			] }] }],
	["E-30", "Nikola I Petrović-Njegoš", "尼古拉一世", "King of Montenegro", 1,
		{ kind: "civilwar", effect: "keg_random", n: 1 }, { opt: true, text: "Add 1 Unrest to the Balkans.",
			steps: [{ q: "unrest", r: "Balkans", n: 1 }] }],
	["E-31", "Nikola Pašić", "尼古拉·帕希奇", "Prime Minister of Serbia", 1,
		{ kind: "civilwar", effect: "keg_random", n: 1 }, { opt: true, text: "Add 2 Unrest to the Balkans.",
			steps: [{ q: "unrest", r: "Balkans", n: 2 }] }],
	["E-32", "Paul Hymans", "保罗·希曼斯", "Belgian Minister for Foreign Affairs", 1,
		{ kind: "rebellion" }, { opt: true, text: "Add 2 Unrest to Europe.",
			steps: [{ q: "unrest", r: "Europe", n: 2 }] }],
	["E-33", "Prince Feisal", "费萨尔亲王", "Arab Leader against Ottomans", 1,
		{ kind: "strike", effect: "controller_happy", n: -2 }, { text: "Either add or remove 2 Unrest from the Middle East.",
			steps: [{ q: "choice", p: "self", options: [
				{ label: "中东 +2 动荡", steps: [{ q: "unrest", r: "Middle East", n: 2 }] },
				{ label: "中东 -2 动荡", steps: [{ q: "unrest", r: "Middle East", n: -2 }] },
			] }] }],
	["E-34", "Marie of Edinburgh", "爱丁堡的玛丽", "Queen of Rumania", 1,
		{ kind: "strike", effect: "happy_per_deployed", n: -1 }, { opt: true, text: "Exhaust 1 influence to either add 1 Unrest to Balkans or 1 Unrest to Europe.",
			steps: [{ q: "choice", p: "self", cost: { infl: 1 }, options: [
				{ label: "巴尔干 +1 动荡", steps: [{ q: "unrest", r: "Balkans", n: 1 }] },
				{ label: "欧洲 +1 动荡", steps: [{ q: "unrest", r: "Europe", n: 1 }] },
			] }] }],
	["E-35", "Robert Borden", "罗伯特·博登", "Prime Minister of Canada", 1,
		{ kind: "disaster", effect: "unrest_random", n: 2 }, { opt: true, text: "Exhaust 2 influence to remove 1 Powderkeg from any Region.",
			steps: [{ q: "remove_keg_choose", cost: 2 }] }],
	["E-36", "Saad Zaghloul", "萨阿德·扎格鲁勒", "Led Egyptian Uprising in 1919", 0,
		{ kind: "rights", effect: "happy_per_deployed", n: -1 }, { text: "Uprising Check in the Middle East.",
			steps: [{ q: "uprising", r: "Middle East" }] }],
	["E-37", "Samuel Gompers", "塞缪尔·冈帕斯", "Founder of International Labor Organization", 1,
		{ kind: "rights", effect: "controller_happy", n: -1 }, { text: "Ending with you, each player either exhausts 3 influence or loses 2 Happiness.",
			steps: [{ q: "each_player", options: [
				{ label: "耗尽 3 影响力", steps: [{ q: "infl", p: "each", n: -3, mode: "exhaust" }] },
				{ label: "幸福度 -2", steps: [{ q: "happy", p: "each", n: -2 }] },
			] }] }],
	["E-38", "Stéphen Pichon", "斯泰芬·皮雄", "French Minister of Foreign Affairs", 1,
		{ kind: "rights", effect: "happy_per_deployed", n: -1 }, { opt: true, text: "Unsettle a League Issue.",
			steps: [{ q: "unsettle", kind: "League", count: 1 }] }],
	["E-39", "Sykes-Picot", "赛克斯-皮科协定", "Middle East Partition (Secret Agreement)", 1,
		{ kind: "suffragettes" }, { opt: true, text: "Spend 1 Influence to add 1 Powder Keg in the Middle East.",
			steps: [{ q: "keg_paid", cost: 1, r: "Middle East" }] }],
	["E-40", "T.E. Lawrence", "T.E.劳伦斯", "Lawrence of Arabia", 1,
		{ kind: "relief", effect: "remove_keg_random", n: 1 }, { text: "Either add or remove 1 Unrest from the Middle East.",
			steps: [{ q: "choice", p: "self", options: [
				{ label: "中东 +1 动荡", steps: [{ q: "unrest", r: "Middle East", n: 1 }] },
				{ label: "中东 -1 动荡", steps: [{ q: "unrest", r: "Middle East", n: -1 }] },
			] }] }],
	["E-41", "Tomáš Masaryk", "托马斯·马萨里克", "Czech statesman", 1,
		{ kind: "relief", effect: "remove_unrest_random", n: 1 }, { opt: true, text: "Exhaust 2 Influence to reduce 2 Unrest from Europe.",
			steps: [{ q: "unrest_paid", cost: 2, r: "Europe", n: -2 }] }],
	["E-42", "Vittorio Orlando", "维托里奥·奥兰多", "Prime Minister of Italy", 1,
		{ kind: "gossip", effect: "recover_all", n: 4 }, { text: "Select a player and two regions. They either exhaust 4 influence OR add 1 Unrest to each.",
			steps: [{ q: "two_regions" }] }],
	["E-43", "W.E.B. Du Bois", "W.E.B.杜波依斯", "American Civil Rights Leader", 1,
		{ kind: "gossip", effect: "all_deployed_exhaust" }, { opt: true, text: "Exhaust 3 Influence to increase Happiness by 2.",
			steps: [{ q: "happy_paid", cost: 3, n: 2 }] }],
	["E-44", "Wellington Koo", "顾维钧", "China's ambassador to the United States", 1,
		{ kind: "maneuvers", effect: "mil_available" }, { opt: true, text: "Exhaust 2 influence and remove 2 Unrest from the Pacific.",
			steps: [{ q: "unrest_paid", cost: 2, r: "Pacific", n: -2 }] }],
	["E-45", "Winston Churchill", "温斯顿·丘吉尔", "British Secretary of State for War", 1,
		{ kind: "maneuvers", effect: "mil_available" }, { opt: true, text: "Take a Deploy action and then gain 1 Happiness.",
			steps: [{ q: "deploy_bonus" }] }],
	["E-46", "Bolshevik Threat", "布尔什维克威胁", "First Red Scare!", 0,
		{ kind: "maneuvers", effect: "mil_available" }, { text: "Uprising Check in Europe. +1 to the die roll.",
			steps: [{ q: "uprising", r: "Europe", mod: 1 }] }],
]

data.EVENTS = EVENT_SRC.map(function (e) {
	return { id: e[0], name: e[1], zh: e[2], sub: e[3], inf: !!e[4], crisis: e[5], conf: e[6] }
})
data.EVENT_BY_ID = {}
data.EVENTS.forEach(function (c) { data.EVENT_BY_ID[c.id] = c })

/* 事件步骤 {q:...} → 中文（服务端 prompt 与客户端共用；与 play.js 的 stepText 同源） */
data.stepsText = function (steps) {
	if (!steps || !steps.length) return ""
	var SPECIAL = { League: "国联", Reparations: "赔款", None: "无" }
	function regionName(r) {
		if (r === "random") return "随机区域"
		for (var i = 0; i < data.REGIONS.length; i++) if (data.REGIONS[i].id === r) return data.REGIONS[i].zh
		return SPECIAL[r] || r
	}
	function whoText(p) {
		var m = { self: "执行者", each: "每位玩家", lowest: "幸福度最低者", chosen: "所选玩家", highest: "幸福度最高者", all: "所有玩家" }
		return m[p] || (data.NATIONS[p] ? data.NATIONS[p].zh : p)
	}
	function stratToken(t) { return (data.STRAT[t] && data.STRAT[t].zh) || t }
	function cn(s) { var m = String(s).match(/[\u4e00-\u9fa5][\s\S]*$/); return m ? m[0] : s }
	function sign(x) { return (x > 0 ? "+" : "") + x }
	function one(st) {
		var n = st.n
		switch (st.q) {
			case "infl": return whoText(st.p) + (st.mode === "exhaust" ? " 弃置 " : st.mode === "recover" ? " 取回 " : " 调整 ") + Math.abs(n) + " 影响力"
			case "happy": return whoText(st.p) + " 幸福度 " + sign(n)
			case "unrest": return regionName(st.r) + " 动荡 " + sign(n)
			case "keg": return regionName(st.r) + " 火药桶 " + sign(n)
			case "uprising": {
				// v1.0.6：卡面带的骰点修正要写出来——旧版只说"起义检定（某区）"，
				// E-3（每个 BC 标记 ±1）与 E-46（+1）的提示与实际检定对不上。
				var uw = (!st.r || st.r === "highest") ? "动荡最高区域" : regionName(st.r)
				var um = ""
				if (st.mod) um += "，骰点 " + sign(st.mod)
				if (st.modToken) um += "，每个「" + stratToken(st.modToken) + "」标记骰点 ±1"
				return "起义检定（" + uw + um + "）"
			}
			case "uprising_or_unrest": return "起义检定，若无起义则动荡 +1"
			case "choice": return "选择：" + (st.options || []).map(function (o) { return cn(o.label) }).join(" / ")
			case "pick_player": return "选择一名玩家"
			case "each_player": return "每位玩家依次选择"
			case "unsettle": {
				// v1.0.6：旧版直接拼 st.kind，会显示「颠覆 League 议题」「颠覆 any 议题」——走现成映射。
				var uk = st.kind === "any" ? "任一国联/赔款" : (st.kind ? regionName(st.kind) : "")
				return "颠覆" + uk + "议题" + (st.count > 1 ? " ×" + st.count : "")
			}
			// v1.0.6：原英文 "Select a player and two regions. They either exhaust 4 influence OR add 1 Unrest to each."
			// 旧中文只写结果、漏了"选一名玩家"和"二选一"两个关键环节。
			case "two_regions": return "选择一名玩家与两个区域：该玩家要么耗尽 4 影响力，要么这两个区域各 +1 动荡"
			case "return_waiting": return "归还某张等候室议题上的全部影响力（由决定者选择）"
			case "infl_per_token": return "每个「" + stratToken(st.token) + "」标记取回 " + n + " 影响力"
			case "unrest_per_token": return "每个「" + stratToken(st.token) + "」标记使" + regionName(st.r) + "动荡 +" + n
			// 卡面原文 "Each player, ending with you, moves a Deployed Military Unit
			// to Exhausted (if one exists)"——每人 1 支，不是把全部军队清空（v109 修）
			case "mil_to_exhausted": return "每位玩家把 1 支已部署军队转入耗尽区（从你开始，以你结束；没有则跳过）"
			case "recover_all": return "收回全部影响力"
			// v1.0.6：原英文 "Add 1 additional Unrest to each Region that gained an Unrest from the Issue being settled."
			// 旧译文"每个已结算议题使动荡 +1"把范围说成了全桌历史，实际只作用于**本张议题**加过动荡的区域。
			case "unrest_from_settled": return "本张议题使哪些区域增加过动荡，这些区域各再 +" + (n || 1)
			case "unrest_settled": return "已结算议题相关区域动荡 " + sign(n || 1)
			case "cond_uprising": return "若" + regionName(st.region) + "议题上没有「" + stratToken(st.token) + "」标记，则在" + regionName(st.region) + "进行起义检定"
			case "remove_keg_choose": return "支付 " + st.cost + " 影响力，选择任意一个区域移除 1 个火药桶"
			case "keg_paid": return "支付 " + st.cost + " 影响力使" + regionName(st.r) + "火药桶 +1"
			case "unrest_paid": return "支付 " + st.cost + " 影响力使" + regionName(st.r) + "动荡 " + sign(n)
			case "happy_paid": return "支付 " + st.cost + " 影响力使幸福度 " + sign(n)
			case "deploy_bonus": return "额外执行一次部署行动（可移动已部署军队），然后幸福度 +1"
			case "most_issues_exhaust": return "议题最多的玩家弃置影响力"
			case "controller_happy": return "控制者幸福度 " + sign(n)
			case "happy_per_deployed": return "每支已部署军队幸福度 " + sign(n)
			case "mil_available_optional": return "可获得 1 支可用军队"
			case "demob": return "复员 1 支军队"
			default: return ""
		}
	}
	return steps.map(one).filter(Boolean).join("；")
}

/* 事件卡上半部分（绿底金字区）的危机文本，逐卡按卡面原文翻译（2026-10-20 卡面提取） */
data.CRISIS_TEXT = {
	"E-1": "起义检定。", "E-2": "起义检定。", "E-3": "起义检定。", "E-4": "起义检定。",
	"E-5": "起义检定。", "E-6": "起义检定。", "E-7": "起义检定。", "E-8": "起义检定。",
	"E-9": "起义检定。",
	"E-10": "起义检定。骰点 -1。", "E-11": "起义检定。骰点 +1。", "E-12": "起义检定。骰点 +1。",
	"E-13": "起义检定。骰点 +1。", "E-14": "起义检定。骰点 +1。", "E-15": "起义检定。骰点 -1。",
	"E-16": "起义检定。骰点 -1。", "E-17": "起义检定。骰点 -1。", "E-18": "起义检定。骰点 -1。",
	"E-19": "起义检定。骰点 -1。",
	"E-20": "正在结算议题所在区域动荡 -1。", "E-21": "正在结算议题所在区域动荡 -1。",
	"E-22": "正在结算议题所在区域动荡 +1。",
	"E-23": "每名玩家每个已部署军队 -1 幸福度。", "E-24": "每名玩家每个已部署军队 -1 幸福度。",
	"E-25": "所有已部署军队移入耗尽区。",
	"E-26": "每名玩家每个已部署军队 -1 幸福度。",
	"E-27": "起义检定。若无议题被颠覆，则动荡 +1。",
	"E-28": "随机区域动荡 +2。", "E-29": "随机区域动荡 +2。",
	"E-30": "随机区域火药桶 +1。", "E-31": "随机区域火药桶 +1。",
	"E-32": "正在结算议题所在区域起义检定。",
	"E-33": "正在结算议题的控制方 -2 幸福度。",
	"E-34": "每名玩家每个已部署军队 -1 幸福度。",
	"E-35": "随机区域动荡 +2。",
	"E-36": "每名玩家每个已部署军队 -1 幸福度。",
	"E-37": "正在结算议题的控制方 -1 幸福度。",
	"E-38": "每名玩家每个已部署军队 -1 幸福度。",
	"E-39": "控制最多议题的玩家将 2 个影响力移入耗尽区（并列则全部并列者执行）。",
	"E-40": "随机区域火药桶 -1。", "E-41": "随机区域动荡 -1。",
	"E-42": "每名玩家回收 4 个耗尽区影响力。",
	"E-43": "所有已部署军队移入耗尽区。",
	"E-44": "从执行者开始，每名玩家可将 1 支已部署或耗尽区军队移回可用区。",
	"E-45": "从执行者开始，每名玩家可将 1 支已部署或耗尽区军队移回可用区。",
	"E-46": "从执行者开始，每名玩家可将 1 支已部署或耗尽区军队移回可用区。",
}

/* ---------------- 战略卡 ----------------
 * cond 类型:
 *   {k:"per_token", token, n}          每个战略标记（全图）
 *   {k:"per_token_flag", token, n}     每个带本国国旗的标记
 *   {k:"per_issue_region", region, n}  控制的该区域议题数 ×n
 *   {k:"sign", who, n, negate}         某国签字/不签字
 *   {k:"happy_x2"}                     幸福度分数翻倍
 *   {k:"unrest_ge", n, vp}             每个起义≥n 的区域
 *   {k:"unrest_le", n, vp}             每个起义≤n 的区域
 *   {k:"per_military", n}              每支未复员军队
 *   {k:"regions_held", table}          控制议题覆盖的不同区域数
 * 计分时 per_token/per_token_flag 统计所有已结算议题上的标记。
 */
data.STRATEGIES = [
	{ id: "S-1", name: "Contain Communism", zh: "遏制共产主义", sub: "Churchill wins the intervention argument",
		conds: [{ k: "per_token", token: "EM", n: 1 }, { k: "per_token", token: "BC", n: 2 }, { k: "per_token_flag", token: "NV", flag: "UK", n: 1 }, { k: "sign", who: ["JP", "IT"], n: 3 }] },
	{ id: "S-2", name: "Reparations", zh: "战争赔款", sub: "The British and French had a strong drive to seek reparations",
		conds: [{ k: "per_token", token: "GC", n: 1 }, { k: "per_token", token: "GR", n: 1 }, { k: "happy_x2" }, { k: "per_issue_region", region: "Reparations", n: 2 }] },
	{ id: "S-3", name: "Revanchism", zh: "复仇主义", sub: "Aggressive policies expand and recover lost territory",
		conds: [{ k: "per_military", n: 2 }, { k: "per_token", token: "EM", n: 1 }, { k: "per_token_flag", token: "NV", flag: "UK", n: 1 }, { k: "sign", who: ["JP", "IT"], n: 3 }] },
	{ id: "S-4", name: "14 Points", zh: "十四条", sub: "Wilson's world view",
		conds: [{ k: "per_token", token: "GC", n: 1 }, { k: "per_token", token: "SD", n: 1 }, { k: "sign", who: ["JP", "IT"], n: 3 }, { k: "per_issue_region", region: "League", n: 2 }] },
	{ id: "S-5", name: "Nation Building", zh: "维系霸权", sub: "British and French keeping their empires under control",
		conds: [{ k: "per_token", token: "EM", n: 1 }, { k: "per_token", token: "NV", n: 1 }, { k: "sign", who: ["JP", "IT"], n: 3, negate: true }, { k: "unrest_ge", n: 4, vp: 1 }] },
	{ id: "S-6", name: "Global Trade", zh: "贸易开放", sub: "Reduced pressure for reparations and global economic growth",
		conds: [{ k: "per_token", token: "IG", n: 2 }, { k: "per_token", token: "GR", n: -1 }, { k: "happy_x2" }, { k: "unrest_le", n: 3, vp: 1 }] },
	{ id: "S-7", name: "Mobilization", zh: "动员", sub: "Use military posture to dampen down German intransigence",
		conds: [{ k: "per_token", token: "IG", n: 1 }, { k: "per_token", token: "GR", n: 1 }, { k: "per_token", token: "EM", n: 1 }, { k: "per_military", n: 1 }] },
	{ id: "S-8", name: "Isolationism", zh: "孤立主义", sub: "Pull back to focus on domestic agendas",
		conds: [{ k: "per_token", token: "IG", n: 1 }, { k: "per_token", token: "SD", n: 1 }, { k: "sign", who: ["JP", "IT"], n: 3, negate: true }, { k: "happy_x2" }] },
	{ id: "S-9", name: "Outlawing War", zh: "废除战争", sub: "Kellogg-Briand pact and post war conferences",
		conds: [{ k: "per_token", token: "GC", n: 1 }, { k: "per_token", token: "BC", n: 2 }, { k: "per_token", token: "SD", n: 1 }, { k: "unrest_le", n: 3, vp: 1 }] },
	{ id: "S-10", name: "Regional Competition", zh: "地区竞争", sub: "The powers work to dominate the five regions",
		conds: [{ k: "unrest_ge", n: 4, vp: 1 }, { k: "per_military", n: 2 }, { k: "sign", who: ["JP", "IT"], n: 3, negate: true }, { k: "regions_held", table: [0, 1, 2, 4, 6] }] },
]
data.STRAT_BY_ID = {}
data.STRATEGIES.forEach(function (c) { data.STRAT_BY_ID[c.id] = c })

/* ---------------- 剧本 ---------------- */
data.SCENARIOS = [
	{ id: "4p", zh: "四人局（英/法/美/意）", roles: data.ROLES_4 },
	{ id: "3p", zh: "三人局（英/法/美）", roles: data.ROLES_3 },
	{ id: "2p", zh: "二人局（英/法 + 中立美国）", roles: data.ROLES_2 },
	// 单人练习：规则与对应人数局完全一致，只是把空座位交给 AI。
	// 执掌国家在创建对局时用「练习局执掌国家」下拉（solo_me）选择，默认英国；
	// bots 是默认 AI 补位（未选/非法时按此回退）。
	// solo_fr/solo_us 是旧剧本 id：保留注册让老存档继续可读，但不在创建下拉展示（hide）。
	{ id: "solo", zh: "单人 · 三人局（练习）", base: "3p", roles: data.ROLES_3, bots: ["FR", "US"], pick: true },
	{ id: "solo_fr", zh: "单人 · 三人局（练习·旧法国入口）", base: "3p", roles: data.ROLES_3, bots: ["UK", "US"], hide: true },
	{ id: "solo_us", zh: "单人 · 三人局（练习·旧美国入口）", base: "3p", roles: data.ROLES_3, bots: ["UK", "FR"], hide: true },
	{ id: "solo4", zh: "单人 · 四人局（练习）", base: "4p", roles: data.ROLES_4, bots: ["FR", "US", "IT"], pick: true },
	{ id: "solo2", zh: "单人 · 二人局（练习）", base: "2p", roles: data.ROLES_2, bots: ["FR"], pick: true },
	// 官方单人局（规则书 §20.1–20.10）：势力战略图标 / PIV / 势力值轨道 / 中途换方 / 20 分胜利 / 官方 bot 脚本。
	// 开局执掌轮位最后的一方（§20.3：The player will start by controlling the faction that will go
	// last in the turn order）——「三方材料顺序可随机或自定」：环由创建选项 turn_order 决定
	// （默认 英→法→美），你执掌这个环的最后一方，bots 在 setup 里按环重算。
	// 平台座位固定为 US（seat），执掌归属（me）可以是英/法——换方只改内部归属，同一个机制。
	{ id: "solo20", zh: "官方单人局 · §20", base: "3p", roles: data.ROLES_3, bots: ["UK", "FR"], solo20: true },
]
data.SCENARIO_BY_ID = {}
data.SCENARIOS.forEach(function (s) {
	if (!s.base) s.base = s.id
	if (!s.bots) s.bots = []
	data.SCENARIO_BY_ID[s.id] = s
})

/* ---------------- 官方单人局（§20）共享口径（服务端 rules.js 与前端 board/refs 共用） ----------------
 * 势力战略图标（§20.2）：每方 3 个，无论议题由谁控制，每个图标给该方计 1 分。
 * 法国：德国遏制 GC、德国赔款 GR、法国帝国 EM(法)；英国：英国舰队 NV(英)、遏制布尔什维克 BC、英国帝国 EM(英)；
 * 美国：民族自决 SD、工业增长 IG、美国舰队 NV(美)。 */
data.SOLO20_ICONS = {
	FR: [{ t: "GC" }, { t: "GR" }, { t: "EM", n: "FR" }],
	UK: [{ t: "NV", n: "UK" }, { t: "BC" }, { t: "EM", n: "UK" }],
	US: [{ t: "SD" }, { t: "IG" }, { t: "NV", n: "US" }],
}
/* 一个战略标记对某方是否有价值（§20.2：议题价值 = 星值 + 对该方有价值的战略标记数）。
 * 带国旗的 NV/EM 只对旗标归属方有价值；NV:ANY 在评估时按"可归己"计（英/美各自的最好情况）。 */
data.SOLO20_tokenValuable = function (s, p) {
	if (!s || !s.t) return false
	if (s.t === "GC" || s.t === "GR") return p === "FR"
	if (s.t === "BC") return p === "UK"
	if (s.t === "SD" || s.t === "IG") return p === "US"
	if (s.t === "NV") return s.n === "ANY" ? (p === "UK" || p === "US") : (p === "UK" && s.n === "UK") || (p === "US" && s.n === "US")
	if (s.t === "EM") return (p === "FR" && s.n === "FR") || (p === "UK" && s.n === "UK")
	return false
}
/* 议题价值（已结算）：星值 + 议题上对该方有价值的标记数 */
data.SOLO20_issueValue = function (issueDef, strat, p) {
	let n = issueDef ? issueDef.vp : 0
	;(strat || []).forEach(function (s) { if (data.SOLO20_tokenValuable(s, p)) n++ })
	return n
}
/* 选项价值（未结算议题的 PIV 评估用）：星值 + 该选项会放置的、对该方有价值的标记数 */
data.SOLO20_optionValue = function (issueDef, opt, p) {
	let n = issueDef ? issueDef.vp : 0
	;(opt && opt.eff || []).forEach(function (e) {
		if (e.t === "strat" && data.SOLO20_tokenValuable({ t: e.s, n: e.who || null }, p)) n++
	})
	return n
}
/* PIV（§20.2）：未结算议题对该方的潜在价值 = 对该方最有利选项的价值 */
data.SOLO20_piv = function (issueDef, p) {
	if (!issueDef || !issueDef.options || !issueDef.options.length) return issueDef ? issueDef.vp : 0
	let m = -99
	issueDef.options.forEach(function (o) {
		const v = data.SOLO20_optionValue(issueDef, o, p)
		if (v > m) m = v
	})
	return m
}
/* 选项给某方带来的幸福度损失（§20.6.1 并列时的次级比较：对己方幸福度损失最小） */
data.SOLO20_optionUnhappy = function (opt, p) {
	let n = 0
	;(opt && opt.eff || []).forEach(function (e) {
		if (e.t === "happy" && e.n < 0 && (e.p === p || e.p === "each")) n += -e.n
	})
	return n
}

/* 前端显示用：效果 → 文本 */
data.effectText = function (e) {
	if (e.t === "unrest") {
		var rg = data.REGIONS.filter(function (r) { return r.id === e.r })[0]
		return (rg ? rg.zh : e.r) + " 动荡 " + (e.n > 0 ? "+" : "") + e.n
	}
	if (e.t === "happy") {
		var n = data.NATIONS[e.p]
		return (n ? n.zh : e.p) + " 幸福度 " + (e.n > 0 ? "+" : "") + e.n
	}
	if (e.t === "strat") {
		var s = data.STRAT[e.s]
		var who = e.who ? "（" + (e.who === "ANY" ? "英/美任选" : data.NATIONS[e.who].zh) + "）" : ""
		return s.zh + who
	}
	return "?"
}

/* 卡图路径统一入口：?v= 缓存串跟随 window.APP_VERSION；未加载时降级 "1.0.0"
 * （兜底值不参与版本串核对）。board.js / refs.js / play.js 共用此入口。 */
data.cardImg = function (kind, id) {
	var v = (typeof window !== "undefined" && window.APP_VERSION) || "1.0.0"
	if (kind === "issue") return "art/cards/issue_" + id + ".jpg?v=" + v
	if (kind === "event") return "art/cards/event_" + String(id).replace("E-", "") + ".jpg?v=" + v
	if (kind === "strat") return "art/cards/strat_" + String(id).replace("S-", "") + ".jpg?v=" + v
	return ""
}

if (typeof module !== "undefined" && module.exports) module.exports = data

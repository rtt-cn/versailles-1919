"use strict"
/* ============================================================================
 *  Versailles 1919 / 凡尔赛1919 —— RTT 模块服务端规则
 *  入口只暴露 roles/scenarios/setup/action/view/finish/query 等（见开发指南 §4）
 * ========================================================================== */

const data = require("./data.js")

/* ---------------- 随机（种子派生，禁止 Math.random） ---------------- */
function rnd(range, game) {
	game.seed = (game.seed * 200105) % 34359738337
	return game.seed % range
}
function roll_die(game) {
	const r = rnd(6, game) + 1
	// 掷骰后封存 undo：不可撤销到掷骰之前（防悔骰）
	game.flags.seal_undo_at = game.log.length + 1
	return r
}
function shuffle(arr, game) {
	for (let i = arr.length - 1; i > 0; i--) {
		const j = rnd(i + 1, game)
		const t = arr[i]; arr[i] = arr[j]; arr[j] = t
	}
	return arr
}

/* ---------------- 杂项 ---------------- */
const REGION_IDS = data.REGIONS.map(function (r) { return r.id })

function log(game, s) { game.log.push(s) }

function happy_get(game, p) { return game.happy[p] }
function happy_add(game, p, n, gameRef) {
	const g = gameRef || game
	if (!(p in g.happy)) return
	if (g.happy[p] === 0) return // 归零后不再变化
	let v = g.happy[p] + n
	if (v > data.HAPPY_MAX) v = data.HAPPY_MAX
	if (v < 0) v = 0
	g.happy[p] = v
	if (n !== 0) log(g, `  · ${data.NATIONS[p].zh} 幸福度 ${n > 0 ? "+" : ""}${n} → ${v}`)
	check_mutiny(g, p)
}

/* 幸福度分段 → 可用军队上限；超编强制复员（只能进 1 号格） */
function mil_total(game, p) {
	const m = game.mil[p]
	if (!m) return 0 // 二人局的美国没有军队
	let n = m.avail + m.exh
	for (const r in m.dep) if (m.dep[r]) n++
	return n
}
function check_mutiny(game, p) {
	if (!game.mil[p]) return
	let n = mil_total(game, p)
	let guard = 0
	// v1.0.5：上限每次复员后重算——复员 +1 幸福度可能把上限抬高一档，
	// 旧实现只在循环外算一次 cap，会多撤一支并多给 1 幸福度
	while (guard++ < 6) {
		const cap = data.militaryCap(game.happy[p])
		if (n <= cap) break
		// 优先复员场上已部署的，其次耗尽区，最后可用
		let src = null
		for (const r in game.mil[p].dep) if (game.mil[p].dep[r] && src === null) src = r
		if (src) {
			delete game.mil[p].dep[src]
			log(game, `  · ${data.NATIONS[p].zh} 哗变：${src} 的军队被迫复员（1 号格）`)
		} else if (game.mil[p].exh > 0) {
			game.mil[p].exh--
			log(game, `  · ${data.NATIONS[p].zh} 哗变：耗尽区军队被迫复员（1 号格）`)
		} else if (game.mil[p].avail > 0) {
			game.mil[p].avail--
			log(game, `  · ${data.NATIONS[p].zh} 哗变：可用军队被迫复员（1 号格）`)
		} else break
		place_demob(game, 1, p)
		// §9.1 / §11.2：幸福度到 0 后「本局剩余时间里该国的一切幸福度调整都被忽略」。
		// 哗变复员的 +1 也是幸福度调整，不能把 0 拉回来（旧实现直接赋值，绕过了 happy_add 的归零闸门）。
		// 军队照样全部复员（cap=0 → 超编必须清空），只是幸福度停在 0。
		if (game.happy[p] > 0) game.happy[p] = Math.min(data.HAPPY_MAX, game.happy[p] + 1)
		n = mil_total(game, p)
	}
}

function place_demob(game, value, p) {
	// 找该数值的空格；1 号格无限
	if (value === 1) {
		game.demob.push({ n: 1, by: p })
		return true
	}
	const idx = game.demob.findIndex(function (s) { return s.n === value && !s.by })
	if (idx >= 0) { game.demob[idx].by = p; return true }
	return false
}

function unrest_add(game, regionId, n) {
	const r = game.regions[regionId]
	if (!r) return
	if (n === 0) return
	if (n > 0) {
		let target = r.unrest + n
		// 不能进入或越过火药桶
		if (target <= r.keg) target = r.keg + 1
		// 不能进入或越过军队所占格
		const milCols = []
		for (const p in game.mil) {
			const c = game.mil[p] && game.mil[p].dep && game.mil[p].dep[regionId]
			if (c) milCols.push(c)
		}
		const cap = milCols.length ? Math.min.apply(null, milCols) - 1 : 8
		if (target > cap) target = cap
		if (target > 8) target = 8
		if (target < 1) target = 1
		target = Math.max(target, 1)
		r.unrest = target
		log(game, `  · ${data.REGIONS.filter(function (x) { return x.id === regionId })[0].zh} 动荡 → ${r.unrest}`)
	} else {
		let target = r.unrest + n
		if (target <= r.keg) target = r.keg + 1
		// 不能左于军队
		const milCols = []
		for (const p in game.mil) {
			const c = game.mil[p] && game.mil[p].dep && game.mil[p].dep[regionId]
			if (c) milCols.push(c)
		}
		if (milCols.length) target = Math.max(target, Math.max.apply(null, milCols) + 1)
		if (target < 1) target = 1
		if (target > 8) target = 8
		if (target >= r.unrest) { log(game, `  · ${regionId} 动荡已到下限，忽略`); return }
		r.unrest = target
		log(game, `  · ${data.REGIONS.filter(function (x) { return x.id === regionId })[0].zh} 动荡 → ${r.unrest}`)
	}
}

function keg_add(game, regionId, n) {
	const r = game.regions[regionId]
	if (!r || !n) return
	let v = r.keg + n
	if (v > data.TRACK.kegMax) v = data.TRACK.kegMax
	if (v < 0) v = 0
	if (v === r.keg) { log(game, `  · ${regionId} 火药桶无法再推进`); return }
	r.keg = v
	log(game, `  · ${data.REGIONS.filter(function (x) { return x.id === regionId })[0].zh} 火药桶 → ${v}`)
	// 若与动荡同格，动荡右移一格
	if (r.unrest <= r.keg) r.unrest = Math.min(8, r.keg + 1)
}

function infl_gain(game, p, n) {
	if (!game.infl[p]) return 0
	// 只能取回**实际存在**的耗尽影响力（守恒：旧实现会在不足时凭空补足，可能突破 15 个上限）
	const take = Math.max(0, Math.min(n, game.infl[p].exh))
	game.infl[p].exh -= take
	game.infl[p].avail += take
	return take
}
function infl_exhaust(game, p, n) {
	if (!game.infl[p]) return 0
	const take = Math.min(n, game.infl[p].avail)
	game.infl[p].avail -= take
	game.infl[p].exh += take
	return take
}

/* ---------------- 议题运行时 ---------------- */
function new_issue(game, id) {
	if (!game.issues[id]) game.issues[id] = { inf: {}, ctrl: null, opt: null, strat: [], settled: false }
	return game.issues[id]
}
function issue_total(game, id, p) {
	const it = game.issues[id]
	return (it && it.inf[p]) || 0
}
function issue_leader(game, id) {
	const it = game.issues[id]
	let best = null, bestN = 0
	for (const p in it.inf) {
		if (it.inf[p] > bestN) { bestN = it.inf[p]; best = p }
	}
	return bestN > 0 ? best : null
}
function issue_is_tied(game, id) {
	const it = game.issues[id]
	let max = 0, cnt = 0
	for (const p in it.inf) { if (it.inf[p] > max) { max = it.inf[p]; cnt = 1 } else if (it.inf[p] === max && max > 0) cnt++ }
	return cnt > 1
}
function issues_in_region(game, p, region) {
	let n = 0
	for (const id in game.issues) {
		const it = game.issues[id]
		if (it.settled && it.ctrl === p) {
			const def = data.ISSUE_BY_ID[id]
			if (def && def.region === region) n++
		}
	}
	return n
}
function all_settled_issues(game) {
	const out = []
	for (const id in game.issues) if (game.issues[id].settled) out.push(id)
	return out
}
function tokens_on_settled(game, token) {
	let n = 0
	all_settled_issues(game).forEach(function (id) {
		const it = game.issues[id]
		it.strat.forEach(function (s) { if (s.t === token) n++ })
	})
	return n
}

/* ---------------- 视图动作收集器 ---------------- */
function mkres() {
	return {
		promptText: "",
		actions: {},
		prompt: function (t) { this.promptText = t },
		action: function (name, arg) {
			if (arg === undefined || arg === null) { this.actions[name] = 1; return }
			const cur = this.actions[name]
			if (cur === undefined) this.actions[name] = [arg]
			else if (cur === 1) this.actions[name] = [arg]
			else if (Array.isArray(cur)) { if (cur.indexOf(arg) < 0) cur.push(arg) }
			else this.actions[name] = [cur, arg]
		},
		apply: function (v) { v.prompt = this.promptText; v.actions = Object.keys(this.actions).length ? this.actions : null },
	}
}


/* 同步平台可见的 active 字段。
 * RTT 平台契约（官方 PoG rules.js:563）：state.active 必须等于"当前该行动的人"，
 * 平台据此判断"轮到你"并在大厅列表标黄。v86 之前 active 是「回合主人」、
 * decider 才是行动者，两者分叉（结算议题时控制方选选项 / 竞价轮转 / 战略卡按星数选…）
 * 时平台就误报「轮到你」——而游戏内其实在等别人。
 * 现在：回合主人存 turnOwner（内部全部读它，行为不变），active 专职平台可见的行动者。 */
/* 旧存档迁移：v86 之前没有 turnOwner 字段（active 就是回合主人）。
 * 上线后仍在进行的老对局要能继续跑，故缺字段时用 active 补齐。 */
function ensureTurnOwner(g) {
	if (!g) return
	if (!g.turnOwner) g.turnOwner = (g.active && g.active !== 'None') ? g.active : (g.roles && g.roles[0])
}

function syncActive(g) {
	if (!g) return
	if (g.state === "game_over") { g.active = "None"; return }
	g.active = g.decider || g.turnOwner || "None"
}

/* ---------------- setup ---------------- */
// 对外剧本清单：过滤 hide 条目（旧剧本 id 仅保留存档兼容，不进创建下拉）
// 实测 genie-rttcn 平台读的是 exports.scenarios（全集），故这里也要过滤，否则隐藏项会泄漏到剧本下拉
exports.scenarios = data.SCENARIOS.filter(function (s) { return !s.hide }).map(function (s) { return s.id })
// 带中文名的剧本清单（测试大厅/创建页下拉用）；hide 条目（旧剧本 id）只保留存档兼容，不对外展示
exports.scenario_list = data.SCENARIOS.filter(function (s) { return !s.hide }).map(function (s) {
	return { id: s.id, zh: s.zh, roles: s.roles, bots: s.bots, pick: s.pick === true }
})
exports.default_scenario = "4p"
exports.is_random_scenario = function () { return false }
// 练习局执掌国家（创建下拉 solo_me）：必须在剧本参战国内；缺省/非法返回 null（按剧本默认 bots 回退）
function solo_me_of(scen, options) {
	if (!scen || !scen.pick) return null
	const me = options && String(options.solo_me || "").toUpperCase()
	return (me && scen.roles.indexOf(me) >= 0) ? me : null
}
/* 顺时针环（行动顺序）：解析创建选项 turn_order
 * 规则书 §回合顺序 只要求"从起始主动玩家起按顺时针"，环的形状来自牌桌实际座位顺序，
 * 所以允许创建时指定：default/缺省 = 按剧本座位表；random = 每局随机一个环；"UK,FR,IT,US" = 显式指定。
 * 必须恰好是本剧本国家的排列，否则回退默认（mode:"invalid"，由 setup 记日志）。
 * 官方单人局（§20.3）同样适用：原文是"三方材料顺序可随机或自定"，你执掌轮位最后的一方，
 * 环变了只换"你执掌谁"，平台座位始终是 US（见 setup 里 game.bots / solo20.me 的重算）。 */
function ring_of(roles, opt) {
	const raw = String(opt === null || opt === undefined ? "" : opt).trim()
	if (!raw || raw === "default") return { mode: "default" }
	if (raw === "random") return { mode: "random" }
	const arr = raw.split(/[,，;；>\s→]+/).map(function (s) { return s.toUpperCase() }).filter(Boolean)
	const uniq = arr.filter(function (p, i) { return arr.indexOf(p) === i })
	const ok = arr.length === roles.length && uniq.length === arr.length &&
		roles.every(function (p) { return arr.indexOf(p) >= 0 })
	if (!ok) return { mode: "invalid", raw: raw }
	return { mode: "set", ring: arr }
}
exports.roles = function (scenario, options) {
	// 座位数 = 剧本里的国家 − AI 补位国家：单人/练习剧本只给玩家留 1 个座位。
	// 练习局（pick）按创建选项 solo_me 定执掌国家——平台建座位/测试大厅都必须把 options 传进来
	const scen = data.SCENARIO_BY_ID[scenario]
	if (!scen) return data.ROLES_4.slice()
	const me = solo_me_of(scen, options)
	if (me) return [me]
	return scen.roles.filter(function (p) { return scen.bots.indexOf(p) < 0 })
}

exports.setup = function (seed, scenario, options) {
	scenario = scenario || "4p"
	// 单人剧本 = 对应人数局 + AI 补位：规则分支一律按 base 走，单人只多一个 bots 名单
	const scen = data.SCENARIO_BY_ID[scenario] || data.SCENARIO_BY_ID["4p"]
	const soloId = scen.id === scen.base ? null : scen.id
	const base = scen.base
	const isSolo20 = scen.solo20 === true   // 官方单人局（规则书 §20.1–20.10）
	const roles = scen.roles.slice()
	const opts = Object.assign({}, options || {})
	// 练习局执掌国家：合法的 solo_me 重算 AI 补位（执掌方以外的全部由 AI 行动），否则维持剧本默认
	const soloMe = solo_me_of(scen, opts)
	const bots = soloMe ? scen.roles.filter(function (p) { return p !== soloMe }) : scen.bots.slice()
	// 创建下拉选了该人数局没有的国家（如三人局选意大利）：按剧本默认（英国座位）回退，日志注明
	const soloMeInvalid = !!scen.pick && !soloMe && !!opts.solo_me

	const game = {
		seed: seed >>> 0,
		scenario: base,
		soloId: soloId,
		bots: bots,
		options: opts,
		roles: roles,
		log: [],
		undo: [],
		state: "turn",
		active: roles[0],
		turn: 1,
		result: null,
		victory: null,
		flags: {},
		issues: {},
		table: [],
		waiting: [],
		discard: [],
		deck: [],
		eventTable: null,
		eventTableCube: null,
		eventWaiting: [],
		eventDeck: [],
		eventDiscard: [],
		regions: {},
		happy: {},
		infl: {},
		mil: {},
		demob: [],
		settled: {},
		strategies: { pool: [], pick: {} },
		settle: null,
		pend: null,
		bid: null,
		uprising: null,
		choice: null,
		eachQ: null,
		decider: null,
		turnOwner: null,   // 回合主人（轮次切换用）；active = 当前该行动的人
		deal: null,        // 待成交的谈判交易 { from, to, n }（规则书 §16.5；公开信息）
		pact: null,        // 协议结束表决 { by, queue, i, votes, need }（房规；1.1.0 起严格多数）
		pactTried: null,   // 本回合已发起过协议结束的人 { turn, by: { 国家: 1 } }（每人每回合限一次）
		navalAsk: null,    // 海/帝标记"英/美任选"待选择 { id, idx, mode }（规则书：选对国旗）
		solo20: null,      // 官方单人局状态 { seat, me, vp, target }（§20；seat=平台座位固定 US，me=当前执掌势力）
		didPolitical: false,
		didMilitary: false,
		pendDeploy: null,   // 丘吉尔 E-45 下半：会议事件内的额外部署 { who }（打断—恢复范式）
		scored: null,
		winners: null,       // §18.5 平局判定后的赢家列表（多人并列 = 共享胜利）
		turn_snaps: [],      // 回退（房规）：每个玩家回合开始的快照 { id, turn, owner, state }（只留最近 REWIND_KEEP 个）
		turn_snap_id: 0,     // 回退快照的单调 id（裁尾后仍唯一，供 rewind_propose 查找）
	}

	// 行动顺序（顺时针环）：见 ring_of()。座位集合仍由 exports.roles() 决定（谁坐哪个国家不变），
	// 这里只决定"谁在谁的顺时针下一位"——回合轮转、竞价顺序、并列取舍都读这个环。
	const ringInfo = ring_of(roles, opts.turn_order)
	if (ringInfo.mode === "random") {
		// 全随机：环 = 本局国家的随机排列（起点另外随机 → 每局谁先、谁挨着谁都不同）
		game.roles = shuffle(game.roles.slice(), game)
	} else if (ringInfo.mode === "set") {
		game.roles = ringInfo.ring
	}

	// 幸福度
	const nations = ["UK", "FR", "US", "IT", "JP"]
	nations.forEach(function (n) { game.happy[n] = data.HAPPY_START })
	// 官方单人局（§20.3）：不使用日本、意大利幸福度标记，收回盒中
	if (isSolo20) { delete game.happy.JP; delete game.happy.IT }
	// 长局选项
	// 规则书 p.10 Play Note：长局里"玩家"幸福度提高到 22 / 24，
	// 但非玩家幸福度（日、意）应始终从 20 起算——意大利在 3p/2p 是非玩家，不能跟着涨。
	const lenMap = { normal: 20, long: 15, longer: 10, longest: 5 }
	const below = lenMap[opts.game_length] || 20
	// 只有真正参战的国家才吃长局加成（JP 永远非玩家；IT 只在 4p 才是玩家）
	const players = game.roles
	if (below <= 10) nations.forEach(function (n) { if (players.indexOf(n) >= 0) game.happy[n] = 22 })
	if (below <= 5) nations.forEach(function (n) { if (players.indexOf(n) >= 0) game.happy[n] = 24 })

	// 影响力 / 军队
	roles.forEach(function (p) {
		game.infl[p] = { avail: 15, exh: 0 }
		game.mil[p] = { avail: 3, exh: 0, dep: {} }
		game.settled[p] = []
	})
	// 二人局（规则书 §19.2）：美国只拿影响力、不设军队、不放幸福度标记；意大利不参战但幸福度照记
	if (base === "2p") {
		game.infl.US = { avail: 15, exh: 0 }
		game.settled.US = []
		delete game.happy.US // 任何改变美国幸福度的效果都被忽略（happy_add 对缺失键自动空转）
	}

	// 区域
	REGION_IDS.forEach(function (rid) {
		game.regions[rid] = { unrest: data.TRACK.startUnrest, keg: data.TRACK.startKeg }
	})
	// 拆兵轨道
	const slots = base === "4p" ? data.DEMOB_FOUR : data.DEMOB_ALWAYS
	game.demob = slots.map(function (n) { return { n: n, by: null } })

	// 议题牌库
	const all = data.ISSUES.filter(function (c) { return c.id !== data.GAME_END_ID }).map(function (c) { return c.id })
	shuffle(all, game)
	game.table = [all.pop(), all.pop()]
	// §20.3：等候室只使用 2 个议题位（版图最上面的等候室位印有 "not for solo"）
	game.waiting = [all.pop(), all.pop()]
	if (!isSolo20) game.waiting.push(all.pop())
	game.discard = [all.pop()]
	// 剩余 46 张：底 N 张 → 冲刺终点 → 其余在上
	const belowCards = all.slice(0, below)
	const rest = all.slice(below)
	if (opts.game_length === "longest") {
		// §5 最长对局变体：冲刺终点与 5 张随机议题卡**洗在一起**放到牌库位（共 6 张在底部）
		game.deck = rest.concat(shuffle(belowCards.concat([data.GAME_END_ID]), game))
	} else {
		game.deck = rest.concat([data.GAME_END_ID]).concat(belowCards)
	}
	game.table.concat(game.waiting, game.discard, game.deck).forEach(function (id) { new_issue(game, id) })

	// 事件牌库
	const evs = data.EVENTS.map(function (e) { return e.id })
	shuffle(evs, game)
	game.eventTable = evs.pop()
	game.eventWaiting = [evs.pop(), evs.pop()]
	game.eventDeck = evs

	// 战略卡：人数 +1 张（§20.2 官方单人局不用战略卡，改用势力战略图标）
	const pool = shuffle(data.STRATEGIES.map(function (s) { return s.id }), game)
	game.strategies.pool = isSolo20 ? [] : pool.slice(0, roles.length + 1)

	// 官方单人局（§20.3）：「三方材料分成三块放在玩家面前，顺序可随机或自定。你开局控制的是
	// 回合顺序中最后行动的那一方。」——环由「行动顺序」选项决定（默认 英→法→美），
	// **你执掌的就是这个环的最后一方**，另外两方由 AI 行动；平台座位恒为 US（seat），
	// 执掌归属（me）可以不是美国——换方机制本来就是 seat≠me，授权走 soloIsMe()。
	// 起始行动方 = 环的第一方（§20.4：按势力顺序依次进行，单人设置不随机起始玩家）。
	if (isSolo20) {
		const soloMe20 = game.roles[game.roles.length - 1]
		game.solo20 = { seat: "US", me: soloMe20, vp: 0, target: Number(opts.solo_target) || 20 }
		game.bots = game.roles.filter(function (p) { return p !== soloMe20 })
		game.active = game.roles[0]
		game.turnOwner = game.roles[0]
	} else {
		// 起始主动玩家随机（规则书 5-2 / Setup · Player Assignments：Randomly determine a starting Active Player）
		// 放在所有洗牌之后：只多消耗一次随机数，牌序/事件序不受影响
		game.active = game.roles[rnd(game.roles.length, game)]
		game.turnOwner = game.active   // 回合主人；active = 当前该行动的人（平台可见）
	}

	syncActive(game)
	log(game, "** 凡尔赛 1919 · 对局开始 **")
	log(game, `剧本：${scen.zh}；${isSolo20 ? `起始行动方：${data.NATIONS[game.turnOwner].zh}（§20.3 你执掌轮位最后的${data.NATIONS[game.solo20.me].zh}）` : `随机起始玩家：${data.NATIONS[game.turnOwner].zh}`}`)
	// 行动顺序（顺时针环）：只在非默认时明说，让玩家知道"谁在谁的下一位"
	if (ringInfo.mode === "set" || ringInfo.mode === "random") {
		log(game, `顺时针顺序：${game.roles.map(function (p) { return data.NATIONS[p].zh }).join(" → ")} → ${data.NATIONS[game.roles[0]].zh}（${ringInfo.mode === "random" ? "本局随机" : "创建时指定"}）`)
	}
	if (ringInfo.mode === "invalid") log(game, `「行动顺序」选项 ${ringInfo.raw} 不是本剧本国家的排列，已按默认座位表行动`)
	if (isSolo20) log(game, `§20.3 顺序可随机或自定：你执掌轮位最后的${data.NATIONS[game.solo20.me].zh}；平台座位固定为美国，执掌归属只在内部切换`)
	if (soloMeInvalid) log(game, `练习局执掌国家 ${opts.solo_me} 不是该人数局参战国，按英国处理`)
	if (base === "2p") log(game, "二人局：每个玩家回合结束时，该玩家必须为美国执行一次政治行动（规则书 §19.3）")
	if (game.bots.length) {
		const baseZh = base === "4p" ? "四人局" : (base === "3p" ? "三人局" : "二人局")
		const botZh = game.bots.map(function (b) { return data.NATIONS[b].zh }).join("、")
		if (isSolo20) {
			log(game, `对手（AI）：${botZh}`)
			log(game, `** 官方单人局（§20）**：你执掌 ${data.NATIONS[game.solo20.me].zh}；不用战略卡，每方按 3 个势力战略图标计分；议题被颠覆时你改控势力值最低的一方；你的势力在回合开始时若势力值唯一最高（且三方都控制至少 1 个议题）得 1 分，达到 ${game.solo20.target} 分即获胜。`)
			log(game, "** §20 提示 **：bot 的行动按官方优先级执行；bot 放置影响力的两个议题、事件执行、bot 并列时的取舍都由你决定——拿不准就你选。")
		} else {
			log(game, `单人练习：${botZh} 由 AI 自动行动${soloMe ? `，你执掌${data.NATIONS[soloMe].zh}` : ""}（其余规则与${baseZh}完全一致）`)
			// 明确边界：练习局不是规则书 §20 的官方单人局，省得玩家以为是"官方 solo"
			log(game, "** 练习局提示 **：AI 是简化对手，不是规则书 §20 的官方单人规则（无势力值轨道 / 无 PIV / 不换方 / 无 20 分目标），且未经充分实测")
		}
	}
	log(game, `桌面 ${game.table.length} 张议题、等候室 ${game.waiting.length} 张；牌库 ${game.deck.length} 张（冲刺终点位于底部第 ${below} 张之上）`)
	// 回退（房规）：记录首个玩家回合开始的快照（干净态、AI 推进前）——之后每个玩家回合开始时在 end_turn 里再记
	recordTurnStart(game)
	if (game.bots.length) botLoop(game)
	// 注意：syncActive 必须放在 botLoop 之后 —— AI 会推进回合，
	// 放在前面会让 active 落后于实际行动者（v86 修：平台据此判「轮到你」）
	syncActive(game)
	return game
}

/* ---------------- view ---------------- */
function pub_issue(game, id, player) {
	const def = data.ISSUE_BY_ID[id]
	const it = game.issues[id]
	return {
		id: id,
		inf: it.inf,
		ctrl: it.ctrl,
		opt: it.opt,
		settled: it.settled,
		strat: it.strat,
	}
}

exports.view = function (state, player) {
	game = state
	ensureTurnOwner(game)
	syncActive(game)
	const v = {
		state: game.state,
		active: game.active,
		prompt: "",
		log: game.log,
		actions: null,
		turn: game.turn,
		scenario: game.scenario,
		soloId: game.soloId || null,
		bots: game.bots || [],
		roles: game.roles,
		decider: game.decider || null,
		turnOwner: game.turnOwner || null,   // 回合主人（轮次归属）；active = 当前该行动的人
		happy: game.happy,
		regions: game.regions,
		infl: {},
		mil: {},
		issues: {},
		table: game.table.slice(),
		waiting: game.waiting.slice(),
		// 弃牌堆是公开信息（规则书 Play Note：You can examine the Discard pile anytime），
		// 顶 6 张供取牌判定，discardAll 供牌堆面板完整查看
		discard: game.discard.slice(0, 6),
		discardAll: game.discard.slice(),
		// 牌库内容按编号排序后公开（顺序仍是隐藏信息，只让玩家知道"还剩哪些牌"）
		deckList: game.deck.slice().sort(),
		eventDeckList: game.eventDeck.slice().sort(),
		deckCount: game.deck.length,
		eventTable: game.eventTable,
		eventTableCube: game.eventTableCube,
		eventWaiting: game.eventWaiting.slice(),
		eventDeckCount: game.eventDeck.length,
		eventDiscardCount: game.eventDiscard.length,
		// 已结算过的事件卡同样公开（每张都曾摆到桌上），供牌堆面板查看
		eventDiscard: game.eventDiscard.slice(),
		demob: game.demob,
		settled: game.settled,
		strategyPool: game.strategies.pool,
		strategyPick: game.strategies.pick,
		// 已选战略卡的即时得分（卡面条件 × 当前局面）。卡面条件与场面都是公开信息，
		// 算出来的分数也公开——和点开卡面看"合计 +N"是同一个口径，这里只是省掉一次点击。
		strategyScore: (function () {
			const out = {}
			game.roles.forEach(function (p) {
				const sid = game.strategies.pick[p]
				if (!sid) return
				const card = data.STRAT_BY_ID[sid]
				if (!card || !card.conds) return
				let v = 0
				card.conds.forEach(function (c) { v += cond_vp(game, p, c) })
				out[p] = v
			})
			return out
		})(),
		settle: game.settle,
		bid: (game.uprising && game.uprising.bid) || game.bid,
		uprising: game.uprising,
		// §20 官方单人局：当前执掌势力 / 平台座位 / 玩家 VP / 目标 / 三方势力值（幸福度轨道标记用）
		solo20: game.solo20 ? {
			me: game.solo20.me,
			seat: game.solo20.seat,
			vp: game.solo20.vp,
			target: game.solo20.target,
			final: game.solo20.final || null,
			strengths: solo_strengths(game),
		} : null,
		choice: game.choice ? { prompt: game.choice.prompt, decider: game.choice.decider, options: (game.choice.options || []).map(function (o) { return { label: o.label } }) } : null,
		// two_regions 选区阶段：已选区域（公开信息，供动作条显示"已选 1/2"并禁用确认）
		twoRegions: game.twoRegions ? { who: game.twoRegions.who, regions: game.twoRegions.regions.slice() } : null,
		reclaim: game.reclaim ? { inf: game.reclaim.inf, dep: game.reclaim.dep.slice() } : null,
		eachQ: game.eachQ ? { who: game.eachQ.who, prompt: game.eachQ.prompt, options: (game.eachQ.options || []).map(function (o) { return { label: o.label } }) } : null,
		didPolitical: game.didPolitical,
		didMilitary: game.didMilitary,
		// place_count 面板数据：两议题各自的最低多数需求 + 可用量（双下拉自由分配用，均为公开信息）
		place: (game.state === "place_count" && game.place && game.place.picks) ? {
			a: { id: game.place.picks[0].id, need: Math.max(1, place_need(game, game.place.picks[0].id, 0)) },
			b: { id: game.place.picks[1].id, need: Math.max(1, place_need(game, game.place.picks[1].id, 0)) },
			avail: game.infl[game.turnOwner].avail,
		} : null,
		result: game.result,
		victory: game.victory,
		scored: game.scored,
	}
	// 影响力/军队：公开（本游戏全公开）
	for (const p in game.infl) v.infl[p] = game.infl[p]
	for (const p in game.mil) v.mil[p] = { avail: game.mil[p].avail, exh: game.mil[p].exh, dep: game.mil[p].dep }
	for (const id in game.issues) {
		const it = game.issues[id]
		if (it.settled || game.table.indexOf(id) >= 0 || game.waiting.indexOf(id) >= 0 || game.discard.indexOf(id) >= 0 || (it.inf && Object.keys(it.inf).length) || (it.strat && it.strat.length)) {
			v.issues[id] = pub_issue(game, id, player)
		}
	}

	// 实时计分：对局中按当前局面给出的估计值（终局被 finish_game 的正式计分覆盖）
	// §20 官方单人局：计分板改列三方势力值（控制议题星值 + 势力战略图标），玩家 VP 另见 solo20
	if (game.solo20) {
		const ss = solo_strengths(game)
		v.scored = ["UK", "FR", "US"].map(function (p) {
			return { p: p, total: ss[p], detail: solo_strength_detail(game, p) }
		}).sort(function (a, b) { return b.total - a.total })
	} else if (!v.scored) {
		v.scored = game.roles.map(function (p) {
			const s = score_player(game, p)
			return { p: p, total: s.total, detail: s.detail }
		}).sort(function (a, b) { return b.total - a.total })
	}

	if (game.state === "game_over") {
		v.prompt = game.victory || "游戏结束"
		return v
	}

	const actor = game.decider || game.turnOwner
	if (game.deal) v.deal = { from: game.deal.from, to: game.deal.to, n: game.deal.n } // 谈判公开
	// 协议结束表决（房规；1.1.1 起同时表决）：所有参战方同时表态，不再排队
	if (game.pact) {
		const p = game.pact
		const total = game.roles.length
		const need = pactNeedOf(game, p)
		const yesN = pactYesCount(p)
		const left = pactLeft(p, game)
		// Observer 没有票：当成"已投"处理，只显示进度、不显示"你同意吗"
		const voted = player === "Observer" ? true : pactVoteDone(game, player)
		v.pact = {
			by: p.by,
			votes: Object.assign({}, p.votes),
			need: need,
			total: total,
			yes: yesN,
			left: left,
			voted: voted,
		}
		v.prompt = voted
			? `协议表决中：${data.NATIONS[p.by].zh} 提议按当前 VP 结束游戏（已 ${yesN}/${need} 票，还有 ${left} 方未表决）`
			: `${data.NATIONS[p.by].zh} 提议按当前 VP 结束游戏（需 ${need}/${total} 票同意，当前 ${yesN} 票赞成），你同意吗？`
		// 投票按钮**不能进 v.actions**：非行动者拿到 view.actions 会被平台判成"轮到你"
		//（client.js 的 is_your_turn 只看 actions 是否为真值）。改走 v.pactVote + 原始 send_message。
		if (!voted && player !== "Observer" && game.roles.indexOf(player) >= 0) v.pactVote = 1
		// 表决期间齿轮菜单恒不可发起，原因也一并下发（前端只显示，不自己判断）
		if (player !== "Observer") v.pactBlock = "已有协议表决进行中"
		return v
	}
	// 回退（房规新增）：公开可回退快照列表；表决进度
	if (game.turn_snaps && game.turn_snaps.length) {
		v.rewindSnaps = game.turn_snaps.map(function (s) { return { id: s.id, turn: s.turn, owner: s.owner } })
	}
	if (game.rewind) {
		v.rewind = {
			by: game.rewind.by,
			queue: game.rewind.queue.slice(),
			i: game.rewind.i,
			votes: Object.assign({}, game.rewind.votes),
			target: game.rewind.target,
			targetTurn: game.rewind.targetTurn,
			targetOwner: game.rewind.targetOwner,
		}
		if (player === game.rewind.queue[game.rewind.i]) {
			v.prompt = `${data.NATIONS[game.rewind.by].zh} 提议回退到第 ${game.rewind.targetTurn} 回合（${data.NATIONS[game.rewind.targetOwner].zh} 行动），你同意吗？`
			v.actions = { rewind_yes: 1, rewind_no: 1 }
			return v
		}
	}
	if (player === "Observer" || (player !== actor && !dealCounterpartIs(game, player) && !soloIsMe(game, player))) {
		v.prompt = inactive_prompt(game)
		// 协议结束（1.1.0）：非当前行动者也能发起。**不能写进 v.actions**——平台 is_your_turn
		// 只看 view.actions 是否为真值（client.js:906），非行动者拿到动作会让标签页误闪「轮到你」。
		// 单独下发 pactCanStart，前端点击时走一次原始 action 发送（服务端仍按 pactBlockReason 校验）。
		// 1.1.1：不能发起时把**具体原因**下发（v.pactBlock），齿轮菜单的悬浮提示与点击 toast 直接显示，
		// 不再让玩家面对一句"现在不能提议结束"猜原因。
		if (player !== "Observer") {
			const why = pactBlockReason(game, player)
			if (why) v.pactBlock = why
			else v.pactCanStart = 1
		}
		return v
	}
	if (player !== actor && !soloIsMe(game, player)) {
		// 待成交交易的对手方（规则书 §16.5：谈判公开；接受后立即结算）
		// v1.0.6：只在 turn 态可成交——deal_accept/deal_decline 的处理函数挂在 states.turn，
		// 发起方一旦进入放置/结算等中间态，再下发按钮只会点了被静默丢弃、交易挂住界面。
		const d = game.deal
		if (d && game.state === "turn") {
			v.prompt = `${data.NATIONS[d.from].zh} 提议把 ${d.n} 个影响力移入耗尽区，让 ${data.NATIONS[d.to].zh} 从自己的耗尽区取回等量——接受后立即结算`
			v.actions = { deal_accept: 1, deal_decline: 1 }
		} else {
			v.prompt = inactive_prompt(game)
		}
		return v
	}
	const res = mkres()
	const S = states[game.state]
	if (S && S.prompt) S.prompt(res)
	res.apply(v)
	if (game.state === "game_over") v.actions = null
	// 1.1.1：行动者的齿轮菜单也要能说清"为什么不能发起"（与非行动者同一口径，共用 pactBlockReason）
	if (player !== "Observer" && game.state === "turn" && v.actions && v.actions.pact_end === undefined) {
		const why = pactBlockReason(game, player)
		if (why) v.pactBlock = why
	}
	return v
}

function inactive_prompt(game) {
	// 协议结束表决（房规；1.1.1 起同时表决）：对局内所有人都能看到表决进度
	if (game.pact) {
		const p = game.pact
		const by = p.by && data.NATIONS[p.by] ? data.NATIONS[p.by].zh : "对方"
		const need = pactNeedOf(game, p)
		const left = pactLeft(p, game)
		return `协议表决中：${by} 提议结束，还有 ${left} 方未表态…（赞成 ${pactYesCount(p)}，需 ${need} 票）`
	}
	if (game.rewind) {
		const w = game.rewind.queue[game.rewind.i]
		const nm = w && data.NATIONS[w] ? data.NATIONS[w].zh : "对方"
		return `回退表决中（${game.rewind.i + 1}/${game.rewind.queue.length}）：等待 ${nm} 表态…`
	}
	// 等待提示具体到玩家名（用户要求 2026-10-21）："等待对方…" → "等待 英国 …"
	const who = game.decider || game.turnOwner
	const name = who && data.NATIONS[who] ? data.NATIONS[who].zh : "对方"
	if (game.decider && game.decider !== game.turnOwner) return `等待 ${name} 做决定…`
	const S = states[game.state]
	if (S && S.inactive) {
		const t = typeof S.inactive === "function" ? S.inactive() : S.inactive
		return t.replace("对方", name)
	}
	return `等待 ${name} 行动…`
}

/* ---------------- action 入口 ---------------- */
let game = null

/* 单步执行（不含 AI 推进）：byBot=true 时不进 undo 栈，
 * 这样玩家撤销自己的动作时能连同之后 AI 的应招一起回滚 */
function applyAction(g, player, action, arg, byBot) {
	game = g
	if (g.state === "game_over") return
	if (typeof arg === "string" && /^\d+$/.test(arg)) arg = Number(arg)

	const actor = g.decider || g.turnOwner
	// 待成交交易的对手方可以接受/拒绝（规则书 §16.5）；这两个动作不进 undo 栈，
	// 否则回合主人的 undo 会被对手方的记录卡住（doUndo 按 side 门控）
	const dealParty = (action === "deal_accept" || action === "deal_decline") && dealCounterpartIs(g, player)
	// 协议结束（1.1.1 起同时表决）：任意参战方都能发起、也都能投票，不必轮到自己。
	// 授权只放行这三个 verb，其余门槛（状态/交易/表决中/本回合已提过/已投过）由
	// pactBlockReason 与 pactVote 统一判断。
	const pactAny = (action === "pact_end" || action === "pact_yes" || action === "pact_no") &&
		g.roles && g.roles.indexOf(player) >= 0
	// §20 换方：平台座位（seat）不变但当前执掌势力（me）可变——座位对 me 的动作始终授权
	if (player !== actor && !dealParty && !pactAny && !soloIsMe(g, player)) {
		log(g, `[忽略] ${player} 在 ${data.NATIONS[actor].zh} 行动时执行 ${action}`)
		return
	}

	// 协议表决期间只接受 pact_yes/pact_no（表决人界面上也只有这两个按钮）——
	// 否则发起人可能在自己的旧界面上继续行动，把回合推到表决之外。
	if (g.pact && action !== "pact_yes" && action !== "pact_no") {
		log(g, `[忽略] 协议表决进行中，不接受动作 ${action}`)
		return
	}
	// 回退表决期间只接受 rewind_yes/rewind_no（同协议表决闸门——发起人不能在旧界面上继续行动）
	if (g.rewind && action !== "rewind_yes" && action !== "rewind_no") {
		log(g, `[忽略] 回退表决进行中，不接受动作 ${action}`)
		return
	}

	const S = states[g.state]
	if (S && typeof S[action] === "function") {
		// v101：只在回合态压栈——一次撤销 = 撤掉整个政治/军事行动，不会退到
		// place_count/pick2 这类中间态（中间态撤销会停在半成品界面，状态不干净）。
		// 栈深 60→12：单条快照 ~7KB，60 条最坏 ~420KB 全进存档（每步都要序列化传输），
		// 12 条 ≈ 90KB，够"撤一个行动/连撤几个回合"。
		// v111：协议结束的三个动作不进栈（投票不是可回退的行动）。
		if (!byBot && action !== "deal_accept" && action !== "deal_decline" &&
			action !== "pact_end" && action !== "pact_yes" && action !== "pact_no" &&
			action !== "rewind_propose" && action !== "rewind_yes" && action !== "rewind_no" &&
			g.state === "turn") pushUndo(g, player)
		S[action](arg, player)
	} else {
		log(g, `[无效动作] ${action} @ ${g.state}`)
	}
}

exports.action = function (state, player, action, arg) {
	game = state
	ensureTurnOwner(game)
	if (game.state === "game_over") return game

	// undo 在权限闸门之前。表决期必须拦住：undo 会整树还原旧快照（快照里 pact/rewind 为 null），
	// 相当于让回合主人用一条旧撤销把别人发起的表决直接抹掉。
	if (action === "undo") {
		if (game.pact || game.rewind) { log(game, "[无效] 表决进行中不能撤销"); return game }
		doUndo(game, player); botLoop(game); syncActive(game); return game
	}

	applyAction(game, player, action, arg, false)
	botLoop(game)
	syncActive(game)
	return game
}

/* ---------------- undo ---------------- */
function snapOf(g) {
	return JSON.stringify(g, function (k, v) {
		// turn_snaps 必须排除（snapTurnOf 已排除）：否则每条 undo 里都内嵌 8 份整局，
		// 单条从 ~7KB 涨到 50KB+，且每步动作都要随存档序列化传输（v1.0.5 修）
		if (k === "undo" || k === "turn_snaps" || k === "log" || k === "scored") return undefined
		return v
	})
}
function pushUndo(g, player) {
	if (!g.undo) g.undo = []
	g.undo.push({ state: snapOf(g), log_len: g.log.length, side: player })
	if (g.undo.length > 12) g.undo.splice(0, g.undo.length - 12)
}
/* 封存撤销：执行后不能再回撤到此刻之前（v101 用户拍板：未知信息知道后不能回撤）。
 * 调用点：掷骰（roll_die 内已有）、结算议题（流程必抽事件卡）、抽二选一、交易成交。 */
function sealUndo(g) {
	g.flags.seal_undo_at = g.log.length + 1
}
/* 玩家此刻能否撤销：栈顶必须是自己最近一条、且未被封存。
 * 多人局里下家一动就会压进自己的条目，side 门控天然挡住"回撤到其他人"。 */
function canUndo(g, player) {
	const st = g.undo && g.undo[g.undo.length - 1]
	if (!st || st.side !== player) return false
	const seal = (g.flags && g.flags.seal_undo_at) || -1
	if (seal >= 0 && st.log_len < seal) return false
	return true
}
function doUndo(g, player) {
	const entry = g.undo[g.undo.length - 1]
	if (!entry) { log(g, "无可撤销的步骤"); return }
	if (entry.side !== player) { log(g, "只能撤销本方最近的动作"); return }
	const seal = (g.flags && g.flags.seal_undo_at) || -1
	if (seal >= 0 && entry.log_len < seal) { log(g, "已掷骰，不可撤销"); return }
	g.undo.pop()
	const save = JSON.parse(entry.state)
	const undoStack = g.undo
	const prevLog = g.log
	Object.keys(g).forEach(function (k) { delete g[k] })
	Object.assign(g, save)
	g.undo = undoStack
	g.log = prevLog
	g.log.length = Math.min(entry.log_len, g.log.length)
	g.log.push("** 已撤销 **")
}

/* ============================================================================
 *  回退到某个历史回合（房规；用户 2026-10-26 拍板：菜单发起 + 对手同意）
 *  与协议结束（pact）同构：任意玩家在自己回合从齿轮菜单选一个历史回合发起 →
 *  其余各方依次全部同意（AI 一律同意，不卡真人）→ 把 state 整体倒回那个回合的快照。
 *  发起不消耗行动、不进 undo 栈；一人不同意即作废。solo20 不提供。
 *  快照按"每个玩家回合开始"存（REWIND_KEEP 个，裁尾）；只留最近 N 个（用户："不用太多回合"）。
 * ========================================================================== */
const REWIND_KEEP = 8
/* 回退快照序列化：排除瞬时/递归字段（undo 栈、快照自身、回退/协议表决状态），
 * 但保留 log（倒回后日志回到那一刻，平台据此识别为一次合法回滚）。 */
function snapTurnOf(g) {
	return JSON.stringify(g, function (k, v) {
		if (k === "undo" || k === "turn_snaps" || k === "rewind" || k === "pact") return undefined
		return v
	})
}
/* 在玩家回合开始时记一份快照（干净态、未行动前）。挂点：setup 首回合 + end_turn 推进后。 */
function recordTurnStart(g) {
	if (!g.turn_snaps) g.turn_snaps = []
	if (g.turn_snap_id == null) g.turn_snap_id = 0
	g.turn_snaps.push({ id: g.turn_snap_id++, turn: g.turn, owner: g.turnOwner, state: snapTurnOf(g) })
	if (g.turn_snaps.length > REWIND_KEEP) g.turn_snaps = g.turn_snaps.slice(-REWIND_KEEP)
}

function rewindStart(g, player, targetId) {
	if (g.rewind) return log(g, "[无效] 已有回退表决进行中")
	if (g.solo20) return log(g, "[无效] 官方单人局（§20）不支持回退")
	if (g.bots && g.bots.indexOf(player) >= 0) return log(g, "[无效] AI 不主动发起回退")
	if (g.deal) return log(g, "[无效] 还有待成交的谈判交易，先处理交易")
	if (g.pact) return log(g, "[无效] 协议表决进行中，不能发起回退")
	if (g.state !== "turn") return log(g, "[无效] 只能在回合阶段发起回退")
	if (player !== g.turnOwner) return log(g, "[无效] 只能在自己的回合发起回退")
	if (targetId == null || isNaN(targetId)) return log(g, "[无效] 未指定回退目标")
	if (!g.turn_snaps || !g.turn_snaps.length) return log(g, "[无效] 还没有可回退的历史回合")
	const snap = g.turn_snaps.find(function (s) { return s.id === targetId })
	if (!snap) return log(g, "[无效] 回退目标快照不存在或已超出保留范围")
	// 只能回退到更早的回合——目标必须严格早于当前最新快照（最新一份 = 现在）
	const latest = g.turn_snaps[g.turn_snaps.length - 1]
	if (targetId >= latest.id) return log(g, "[无效] 只能回退到更早的回合")
	const ring = g.roles
	if (!ring || ring.length < 2) return log(g, "[无效] 参战方不足两方，无法发起回退")
	const i0 = ring.indexOf(player)
	const queue = []
	for (let k = 1; k < ring.length; k++) queue.push(ring[(i0 + k) % ring.length])
	g.rewind = { by: player, target: targetId, targetTurn: snap.turn, targetOwner: snap.owner, queue: queue, i: 0, votes: {} }
	g.rewind.votes[player] = true
	log(g, `【回退】${data.NATIONS[player].zh} 提议回退到第 ${snap.turn} 回合（${data.NATIONS[snap.owner].zh} 行动，需其余 ${queue.length} 方全部同意）`)
	if (!queue.length) return rewindClose(g)
	g.decider = queue[0]
	log(g, `【回退】等待 ${data.NATIONS[queue[0]].zh} 表决…`)
}
function rewindVote(g, player, yes) {
	const p = g.rewind
	if (!p) return log(g, "[无效] 当前没有进行中的回退表决")
	if (p.queue[p.i] !== player) return log(g, "[无效] 还没轮到你表决")
	p.votes[player] = !!yes
	if (!yes) {
		log(g, `【回退】${data.NATIONS[player].zh} 不同意 → 回退作废，继续对局`)
		g.rewind = null
		g.decider = null
		return
	}
	p.i++
	if (p.i >= p.queue.length) return rewindClose(g)
	g.decider = p.queue[p.i]
	log(g, `【回退】${data.NATIONS[player].zh} 同意。等待 ${data.NATIONS[p.queue[p.i]].zh} 表决…`)
}
function rewindClose(g) {
	const target = g.rewind.target
	g.rewind = null
	g.decider = null
	executeRewind(g, target)
}
function executeRewind(g, targetId) {
	const snap = g.turn_snaps && g.turn_snaps.find(function (s) { return s.id === targetId })
	if (!snap) return log(g, "[无效] 回退目标快照已不存在")
	const save = JSON.parse(snap.state)
	// 与 doUndo 同款整树还原：先清空所有键再灌入快照（快照含 log，日志回到那一刻）
	Object.keys(g).forEach(function (k) { delete g[k] })
	Object.assign(g, save)
	g.turn_snaps = []      // 倒回后历史快照作废，重新积累
	g.turn_snap_id = 0
	g.undo = []            // 单步撤销栈指向未来，清空
	g.rewind = null
	g.pact = null
	g.decider = null
	syncActive(g)
	// 追加一条回退记录（平台据此识别 log 缩短 = 合法回滚）
	log(g, `【回退】已回到第 ${g.turn} 回合 · ${data.NATIONS[g.turnOwner].zh} 行动（经全员同意）`)
}

/* ============================================================================
 *  状态机
 * ========================================================================== */
const states = {}

/* ---------- 回合：政治行动 / 军事行动 ---------- */
/* 待成交交易里非发起方的一方。发起方永远是当前回合主人（交易只在回合阶段发起），
 * 所以对手方 = 不是 turnOwner 的那一方。 */
function dealCounterpart(g) {
	if (!g.deal) return null
	return g.deal.from === g.turnOwner ? g.deal.to : g.deal.from
}
function dealCounterpartIs(g, p) { return !!g.deal && dealCounterpart(g) === p }

/* ---------- 协议结束（房规；1.1.0 起：任意玩家可发起 + 严格多数） ----------
 * 用户 2026-11-04 拍板：
 *   - 任意参战方都能发起，不必轮到自己；同一玩家同一回合（g.turn）只能发起一次。
 *   - 严格多数（4 方 3 票 / 3 方 2 票 / 2 人局 2 票 = 双方同意）。
 *   - 票数定局即截止：赞成到门槛立即封盘；剩余未表态人数已凑不够门槛则立即作废。
 * 顺序表决：g.pact = { by, queue, i, votes, need }，decider 指向当前表决人，
 * 平台"轮到你"（active）与授权闸门（player === decider）都天然成立。
 * 发起不消耗行动、不进 undo 栈。 */
function pactNeed(g) {
	return Math.floor(((g.roles && g.roles.length) || 1) / 2) + 1
}
/* 旧存档里进行中的表决没有 need：按发起时的"全体同意"口径跑完，避免热更新半途改规则。 */
function pactNeedOf(g, p) {
	if (p && p.need) return p.need
	if (p && p.queue) return p.queue.length + 1     // 旧存档（顺序队列）：按发起时的"全体同意"口径跑完
	if (p && p.voters) return p.voters.length + 1
	return pactNeed(g)
}
/* 返回不能发起的原因；null = 可发起。视图与 pactStart 共用，避免两处条件漂移。 */
function pactBlockReason(g, player) {
	if (g.pact) return "已有协议表决进行中"
	if (g.rewind) return "回退表决进行中，不能发起协议结束"
	if (g.solo20) return "官方单人局（§20）以 20 分为目标，不支持协议结束"
	if (g.bots && g.bots.indexOf(player) >= 0) return "AI 不主动发起协议结束"
	if (g.deal) return "还有待成交的谈判交易，先处理交易"
	if (g.state !== "turn") return "只能在回合阶段发起协议结束"
	if (g.decider) return "还有未完成的决定，先处理完再发起"
	if (!g.roles || g.roles.indexOf(player) < 0) return "只有参战方可以发起协议结束"
	if (g.roles.length < 2) return "参战方不足两方，无法发起协议结束"
	if (g.pactTried && g.pactTried.turn === g.turn && g.pactTried.by && g.pactTried.by[player])
		return "你本回合已经发起过一次协议表决"
	return null
}
function canProposePact(g, player) { return pactBlockReason(g, player) === null }
function pactYesCount(p) {
	let n = 0
	if (p && p.votes) Object.keys(p.votes).forEach(function (k) { if (p.votes[k]) n++ })
	return n
}
/* 1.1.1（用户 11-04 拍板）：改成**同时表决**——不再排队等某一个人。
 * 原版是顺序队列（queue/i），只要队列第一个人不动，全桌都卡住；改成所有参战方
 * 同时拿到同意/拒绝，任意顺序投，票数一变就重新判断定局条件：
 *   ① 赞成 ≥ need        → 立即封盘（其余人不必再投）
 *   ② 赞成 + 未投 < need → 立即作废（再怎么投也过不了）
 * 表决期间 g.decider 恒为 null（没有"当前表决人"），普通动作由 applyAction 的闸门挡住，
 * 视图也整体早返回（见 exports.view 的 pact 分支），所以回合主人不会拿到正常动作条。 */
function pactVoters(p, g) {
	// 旧存档没有 voters → 用 queue 兜底（queue 里是"除发起人外的全部人"）
	if (p && p.voters) return p.voters
	if (p && p.queue) return p.queue
	return (g.roles || []).filter(function (x) { return x !== (p && p.by) })
}
function pactLeft(p, g) {
	const voted = (p && p.votes) || {}
	return pactVoters(p, g).filter(function (q) { return !Object.prototype.hasOwnProperty.call(voted, q) }).length
}
function pactVoteDone(g, player) {
	const voted = (g.pact && g.pact.votes) || {}
	return Object.prototype.hasOwnProperty.call(voted, player)
}
function pactStart(g, player) {
	const why = pactBlockReason(g, player)
	if (why) return log(g, "[无效] " + why)
	const ring = g.roles
	const voters = ring.filter(function (p) { return p !== player })
	const need = pactNeed(g)
	g.pact = { by: player, voters: voters, votes: {}, need: need }
	if (!g.pactTried || g.pactTried.turn !== g.turn || !g.pactTried.by) g.pactTried = { turn: g.turn, by: {} }
	g.pactTried.by[player] = 1
	g.pact.votes[player] = true
	log(g, `【协议结束】${data.NATIONS[player].zh} 提议按当前 VP 结束游戏（需 ${need}/${ring.length} 票同意，发起方已计 1 票）`)
	if (need <= 1 || !voters.length) return pactClose(g)
	g.decider = null
	log(g, `【协议结束】其余 ${voters.length} 方同时表决中…（已 1/${need} 票）`)
}
function pactVote(g, player, yes) {
	const p = g.pact
	if (!p) return log(g, "[无效] 当前没有进行中的协议表决")
	if (!g.roles || g.roles.indexOf(player) < 0) return log(g, "[无效] 只有参战方可以表决")
	if (pactVoteDone(g, player)) return log(g, "[无效] 你已经投过票了")
	p.votes[player] = !!yes
	const total = g.roles.length
	const need = pactNeedOf(g, p)
	const yesN = pactYesCount(p)
	const left = pactLeft(p, g)
	const head = `【协议结束】${data.NATIONS[player].zh} ${yes ? "同意" : "不同意"}（${yesN}/${total} 票赞成，需 ${need} 票）`
	// ① 够票 → 立即封盘（剩下的人不必再投）
	if (yesN >= need) { log(g, head); return pactClose(g) }
	// ② 剩余未表态的人全投赞成也凑不够 → 立即作废，不再等 AFK
	if (yesN + left < need) {
		log(g, head + `→ 剩余 ${left} 方即使全同意也无法通过，协议作废，继续对局`)
		g.pact = null
		g.decider = null
		return
	}
	log(g, head + `，还有 ${left} 方未表决…`)
}
function pactClose(g) {
	const p = g.pact
	const total = g.roles.length
	const need = pactNeedOf(g, p)
	const yesN = pactYesCount(p)
	g.pact = null
	g.decider = null
	log(g, `【协议结束】${yesN}/${total} 票赞成（需 ${need} 票），按当前 VP 结算封盘`)
	finish_game(g, "pact")
}

states.turn = {
	inactive: "等待对方行动…",
	prompt(res) {
		const p = game.turnOwner
		const parts = []
		parts.push(`${data.NATIONS[p].zh} 的回合`)
		// 先做了军事行动则政治行动仍必须完成（规则书：政治行动为强制项）
		if (game.didMilitary && !game.didPolitical) parts.push("军事行动已完成，还需执行政治行动（放置 / 回收 / 结算 三选一）")
		if (game.didPolitical) parts.push("政治行动已完成")
		res.prompt(parts.join(" · "))
		// 撤销（v101）：栈顶是自己最近一条且未封存时才暴露（canUndo 里做双重门控）。
		// 只在回合态给——中间态的半成品不撤，结算/抽牌/交易成交后封存。
		// v1.0.6：solo20 的栈记的是**平台座位**（恒 US），而 turnOwner 是执掌势力——
		// 旧版拿势力去比座位，换方后撤销按钮永远不出现（后端本来是认的）。
		const undoWho = game.solo20 ? game.solo20.seat : p
		if (canUndo(game, undoWho)) res.action("undo")
		if (!game.didPolitical) {
			// §20.4 例外：官方单人局中你若在桌面两个议题上影响力都最多，必须结算其中一个
			const soloForced = game.solo20 && game.turnOwner === game.solo20.me &&
				game.table.length === 2 &&
				issue_leader(game, game.table[0]) === game.solo20.me &&
				issue_leader(game, game.table[1]) === game.solo20.me
			if (soloForced) parts.push("§20.4：你在桌面两个议题上都领先，必须结算其中一个")
			if (!soloForced && place_feasible(game)) res.action("pol_place")
			if (!soloForced && (game.infl[p].exh > 0 || game.mil[p].exh > 0 || Object.keys(game.mil[p].dep).length > 0)) res.action("pol_reclaim")
			const can = game.table.filter(function (id) {
				const it = game.issues[id]
				let n = 0
				for (const q in it.inf) n += it.inf[q]
				return n > 0
			})
			can.forEach(function (id) { res.action("pol_settle", id) })
			// §20.5 政治 4：官方单人局的 bot 可以没有政治行动（无可回收、无可结算时跳过）
			if (game.solo20 && game.bots.indexOf(game.turnOwner) >= 0) res.action("solo_bot_pass")
		}
		// 军事行动入口：军队全在场（avail=0）时也必须给——规则允许已部署军队换格/换区，
		// 否则玩家会卡在"没有任何按钮可点"的状态
		if (!(game.scenario === "2p" && game.usDone) && !game.didMilitary) {
			if (game.mil[p].avail > 0 || Object.keys(game.mil[p].dep).length > 0) res.action("mil_deploy")
			if (mil_total(game, p) > 0) res.action("mil_demob")
		}
		if (game.didPolitical) res.action("end_turn")
		else if (!res.actions.pol_place && !res.actions.pol_reclaim && !res.actions.pol_settle) {
			// 房规（用户确认）：无合法政治行动时，允许强制结算任一桌面议题（豁免"至少 1 影响力"前置）
			// ——结算流程会推进步骤 1/3，把困在等候室议题上的影响力带回，解锁死局
			game.table.forEach(function (id) { res.action("pol_settle", id) })
			res.action("stuck_pass")
		}
		// 谈判交易（规则书 §16.5）：当前玩家可选对手/数量/方向发起；不占政治行动，
		// 对手接受后立即结算。out=我送出（我可用）/ 对方取回（对方耗尽）；
		// in=对方送出（对方可用）/ 我取回（我耗尽）——两个约束都封顶。
		if (game.roles.length > 1) {
			const me = game.turnOwner
			game.roles.forEach(function (p) {
				if (p === me) return
				const maxOut = Math.min(6, game.infl[me].avail, game.infl[p].exh)
				const maxIn = Math.min(6, game.infl[p].avail, game.infl[me].exh)
				for (let n = 1; n <= maxOut; n++) res.action("deal_offer", p + "|" + n + "|out")
				for (let n = 1; n <= maxIn; n++) res.action("deal_offer", p + "|" + n + "|in")
			})
		}
		if (game.deal) res.action("deal_cancel")
		// 协议结束（房规；1.1.0 起任意玩家都能发起、严格多数）：这里只负责当前行动者的入口，
		// 非行动者的入口在 exports.view 的 inactive 分支单独下发（平台 send_action 按 view.actions 校验 verb）。
		// AI 一律同意（botRespondPact），是否封盘交给真人；solo20 不提供。
		// 回退到回合（房规新增）：任意玩家在自己回合可发起，选一个历史回合，其余各方全部同意即倒回。
		// solo20 不提供；表决期间（g.rewind）与 pending 交易/协议表决期间不叠加发起。
		if (game.roles.length > 1 && !game.solo20 && !game.deal && !game.pact && !game.rewind &&
			game.turn_snaps && game.turn_snaps.length > 1) {
			// 动作名必须等于 states.turn 里的处理函数名（rewind_propose）：平台 send_action
			// 用 verb 去 view.actions 里校验、再用同一字符串派发。旧的 res.action("rewind")
			// 只暴露了 "rewind"，前端发 rewind_propose 会被平台校验直接丢弃（v1.0.5 修）。
			game.turn_snaps.forEach(function (s) { res.action("rewind_propose", s.id) })
		}
		if (canProposePact(game, game.turnOwner)) res.action("pact_end")
	},
	/* ---- 协议结束（房规） ---- */
	pact_end(arg, player) { pactStart(game, player) },
	pact_yes(arg, player) { pactVote(game, player, true) },
	pact_no(arg, player) { pactVote(game, player, false) },
	/* ---- 回退到回合（房规新增；菜单发起 + 全员同意） ---- */
	rewind_propose(arg, player) { rewindStart(game, player, Number(arg)) },
	rewind_yes(arg, player) { rewindVote(game, player, true) },
	rewind_no(arg, player) { rewindVote(game, player, false) },
	stuck_pass() {
		log(game, `[提示] ${data.NATIONS[game.turnOwner].zh} 无合法政治行动，回合跳过`)
		game.didPolitical = true
		end_turn(game)
	},
	/* §20.5 政治 4：官方单人局的 bot 在无可回收、无可结算时不执行政治行动，直接结束回合 */
	solo_bot_pass() {
		if (!game.solo20 || game.bots.indexOf(game.turnOwner) < 0) return log(game, "[无效] 仅官方单人局的 bot 可跳过政治行动")
		log(game, `[§20.5] ${data.NATIONS[game.turnOwner].zh} 无可执行的政治行动，本回合跳过`)
		end_turn(game)
	},
	/* —— 谈判交易（规则书 §16.5 Negotiations）——
	 * 发起方永远是当前回合主人；对手接受后立即结算。
	 * 规则原文：一方把至多 6 个影响力从可用移入**自己的耗尽区**，让另一方从
	 * **自己的耗尽区**取回等量回可用（各走各的耗尽归属，不直接交换道具，合 §16.1）。
	 * 所以：送出方 可用 −n → 耗尽 +n（之后可回收）；接收方 耗尽 −n → 可用 +n（须有 n 个耗尽）。
	 * 提议公开（view.deal）；回合结束未成交则失效（"只对当前这笔交易有效"）。 */
	deal_offer(arg) {
		const parts = String(arg).split("|")
		const to = parts[0], n = Number(parts[1]), dir = parts[2] || "out"
		const me = game.turnOwner
		if (game.roles.indexOf(to) < 0 || to === me) return log(game, "[无效] 交易对手无效")
		if (!(n >= 1 && n <= 6)) return log(game, "[无效] 交易数量须为 1–6")
		const from = dir === "out" ? me : to
		const recv = dir === "out" ? to : me
		if (game.infl[from].avail < n) return log(game, "[无效] 送出方可用影响力不足")
		if (game.infl[recv].exh < n) return log(game, "[无效] 接收方耗尽区影响力不足（无可取回）")
		if (game.deal) log(game, `【谈判】撤回旧提议（${data.NATIONS[game.deal.from].zh} → ${data.NATIONS[game.deal.to].zh} ${game.deal.n}）`)
		game.deal = { from: from, to: recv, n: n }
		log(game, `【谈判】${data.NATIONS[me].zh} 提议：${data.NATIONS[from].zh} 把 ${n} 个影响力移入耗尽区，让 ${data.NATIONS[recv].zh} 从自己的耗尽区取回 ${n} 个（接受后生效，回合结束失效）`)
	},
	deal_cancel() {
		if (!game.deal) return
		log(game, `【谈判】${data.NATIONS[game.turnOwner].zh} 撤回了交易提议`)
		game.deal = null
	},
	deal_accept(arg, player) {
		const d = game.deal
		if (!d) return log(game, "[无效] 没有待成交的交易")
		if (player !== dealCounterpart(game)) return log(game, "[无效] 只有交易对手可以接受")
		sealUndo(game)   // 对手已对交易表态——成交后发起方不能再回撤整个交易
		if (game.infl[d.from].avail < d.n) {
			log(game, `【谈判】成交失败：${data.NATIONS[d.from].zh} 可用影响力不足（剩 ${game.infl[d.from].avail}）`)
			game.deal = null
			return
		}
		if (game.infl[d.to].exh < d.n) {
			log(game, `【谈判】成交失败：${data.NATIONS[d.to].zh} 耗尽区不足（剩 ${game.infl[d.to].exh}）`)
			game.deal = null
			return
		}
		infl_exhaust(game, d.from, d.n)   // 送出方：可用 → 自己的耗尽区
		game.infl[d.to].exh -= d.n        // 接收方：从自己的耗尽区取回
		game.infl[d.to].avail += d.n
		log(game, `【谈判】成交：${data.NATIONS[d.from].zh} 把 ${d.n} 个影响力移入耗尽区，${data.NATIONS[d.to].zh} 从自己的耗尽区取回 ${d.n} 个`)
		game.deal = null
	},
	deal_decline(arg, player) {
		const d = game.deal
		if (!d) return log(game, "[无效] 没有待成交的交易")
		if (player !== dealCounterpart(game)) return log(game, "[无效] 只有交易对手可以回应")
		log(game, `【谈判】${data.NATIONS[player].zh} 拒绝了交易提议`)
		game.deal = null
	},
	pol_place() {
		if (game.didPolitical) return log(game, "[无效] 本回合已执行政治行动")
		game.state = "place_1"
		game.place = { picks: [] }
		log(game, `${data.NATIONS[game.turnOwner].zh} 选择【放置影响力】`)
	},
	pol_reclaim() {
		if (game.didPolitical) return log(game, "[无效] 本回合已执行政治行动")
		if (game.infl[game.turnOwner].exh === 0 && game.mil[game.turnOwner].exh === 0 && Object.keys(game.mil[game.turnOwner].dep).length === 0) {
			log(game, "[无效] 没有可回收的影响力或军队")
			return
		}
		game.state = "reclaim"
		game.reclaim = { inf: Math.min(6, game.infl[game.turnOwner].exh), dep: [] }
		// 若没有耗尽区影响力/军队可收，默认勾选全部已部署军队（可再点掉）
		if (game.reclaim.inf === 0 && game.mil[game.turnOwner].exh === 0) {
			game.reclaim.dep = Object.keys(game.mil[game.turnOwner].dep).filter(function (r) { return game.mil[game.turnOwner].dep[r] })
		}
		log(game, `${data.NATIONS[game.turnOwner].zh} 选择【回收影响力/军队】`)
	},
	pol_settle(id) {
		if (game.didPolitical) return log(game, "[无效] 本回合已执行政治行动")
		if (game.table.indexOf(id) < 0) return log(game, "[无效] 该议题不在桌面")
		sealUndo(game)   // 结算流程必抽事件卡（步骤 5）——未知信息即将揭示，此后不可回撤
		let n = 0
		for (const q in game.issues[id].inf) n += game.issues[id].inf[q]
		if (n <= 0) log(game, "[房规] 强制结算无影响力议题（解锁政治行动死局）")
		game.didPolitical = true
		// §17.2.3：冲刺终点「不执行常规结算的任何步骤，直接进入终局计分」
		if (id === data.GAME_END_ID) { settle_game_end(game, id); return }
		start_settle(game, id)
	},
	mil_deploy() {
		if (game.didMilitary) return log(game, "[无效] 本回合已执行军事行动（一回合仅一个军事行动）")
		game.state = "deploy_pick"
		game.deploy = null
	},
	mil_demob() {
		// §7：每回合只有一次可选军事行动——与 mil_deploy 同款闸门（UI 已挡，这里补服务端校验）
		if (game.didMilitary) return log(game, "[无效] 本回合已执行军事行动（一回合仅一个军事行动）")
		game.state = "demob_pick"
	},
	end_turn() {
		if (!game.didPolitical) return log(game, "[无效] 必须先执行政治行动")
		end_turn(game)
	},
}

/* ---------- 放置影响力 ---------- */
states.place_1 = {
	inactive: "等待对方放置影响力…",
	prompt(res) {
		res.prompt("放置影响力：选择第一个议题（必须共放置于两个议题，且放置后你在两个议题上都是多数）")
		const list = game.table.concat(game.waiting)
		list.forEach(function (id) {
			const other = list.filter(function (x) { return x !== id })
			const ok = other.some(function (x) { return place_pair_ok(game, id, x) })
			if (ok) res.action("pick1", id)
		})
		res.action("bail") // 常驻返回：未放置任何影响力，放弃不违反规则
	},
	bail() {
		game.place = null
		game.state = "turn"
		log(game, "[提示] 放弃本次放置影响力，返回行动选择")
	},
	pick1(id) {
		if (game.table.indexOf(id) < 0 && game.waiting.indexOf(id) < 0) return
		game.place.picks.push({ id: id, n: 1 })
		game.state = "place_2"
	},
}

	states.place_2 = {
	inactive: "等待对方放置影响力…",
	prompt(res) {
		const need = game.place.picks[0]
		const needN = place_need(game, need.id, 0)
		game.table.concat(game.waiting).forEach(function (id) {
			if (id !== need.id && place_pair_ok(game, need.id, id)) res.action("pick2", id)
		})
		res.action("bail") // 常驻返回：仅选定议题、尚未放置，放弃无副作用
		res.prompt(`已选 ${data.ISSUE_BY_ID[need.id].zh}（需至少 ${needN || 1}）。请选第二个议题（不能与第一个相同）`)
	},
	bail() {
		game.place = { picks: [] }
		game.state = "place_1"
		log(game, "[提示] 返回重新选择第一个议题")
	},
	pick2(id) {
		if (id === game.place.picks[0].id) return log(game, "[无效] 不能对同一议题放置两次")
		if (game.table.indexOf(id) < 0 && game.waiting.indexOf(id) < 0) return
		game.place.picks.push({ id: id, n: 1 })
		game.state = "place_count"
	},
}


/* 放置影响力可行性：任取两个不同议题，所需总数 <= 可用影响力 */
function place_need_min(g, id) { return Math.max(1, place_need(g, id, 0)) }
function place_feasible(g) {
	const avail = g.infl[g.turnOwner].avail
	const list = g.table.concat(g.waiting)
	for (let i = 0; i < list.length; i++) {
		for (let j = i + 1; j < list.length; j++) {
			if (place_need_min(g, list[i]) + place_need_min(g, list[j]) <= avail) return true
		}
	}
	return false
}
function place_pair_ok(g, a, b) {
	const avail = g.infl[g.turnOwner].avail
	return place_need_min(g, a) + place_need_min(g, b) <= avail
}

/* 在指定议题上取得多数所需的影响力（相对其他玩家最大值） */
function place_need(g, id, extra) {
	const it = g.issues[id]
	const me = g.turnOwner
	let maxOther = 0
	let maxAll = 0
	for (const p in it.inf) {
		if (it.inf[p] > maxOther && p !== me) maxOther = it.inf[p]
		if (it.inf[p] > maxAll) maxAll = it.inf[p]
	}
	const mineNow = (it.inf[me] || 0) + (extra || 0)
	if (mineNow > maxOther) return 0
	return maxOther - mineNow + 1
}

states.place_count = {
	inactive: "等待对方放置影响力…",
	prompt(res) {
		const picks = game.place.picks
		const avail = game.infl[game.turnOwner].avail
		const need1 = Math.max(1, place_need(game, picks[0].id, 0))
		const need2 = Math.max(1, place_need(game, picks[1].id, 0))
		res.prompt(`分别为两个议题选择放置数量（${data.ISSUE_BY_ID[picks[0].id].zh} 至少 ${need1}，${data.ISSUE_BY_ID[picks[1].id].zh} 至少 ${need2}，合计不超过 ${avail}）`)
		// 平台按 indexOf(arg) 校验数组动作，合法组合直接列成 "n1|n2" 字符串（与竞价 "mil|inf" 同款）
		let any = false
		for (let n1 = need1; n1 <= avail; n1++) {
			for (let n2 = need2; n2 <= avail; n2++) {
				if (n1 + n2 <= avail) { res.action("amount", n1 + "|" + n2); any = true }
			}
		}
		if (!any) res.action("bail")
		res.action("bail") // 常驻返回：尚未放置任何影响力，放弃无副作用
	},
	bail() {
		// 返回上一级：重新选择第二个议题（第一个保留）
		game.place.picks = [game.place.picks[0]]
		game.state = "place_2"
		log(game, "[提示] 返回重新选择第二个议题")
	},
	amount(arg) {
		// 规则书 Place Influence：两个议题各自取得多数即可，数量自由分配（多余筹码可放任一边做威慑）
		const g = game
		const picks = g.place.picks
		const avail = g.infl[g.turnOwner].avail
		const parts = String(arg).split("|").map(Number)
		const n1 = parts[0]
		const n2 = parts.length > 1 ? parts[1] : null // 未带第二值时按最低多数兜底
		const need1 = Math.max(1, place_need(g, picks[0].id, 0))
		const need2 = Math.max(1, place_need(g, picks[1].id, 0))
		if (!n1 || n1 < 1) return
		if (!n2) {
			if (n1 + need2 > avail) { log(g, `[无效] 可用影响力不足（需要 ${n1 + need2}，只有 ${avail}）`); return }
			apply_place(g, picks[0].id, n1)
			apply_place(g, picks[1].id, need2)
			finish_political(g, `放置影响力：${data.ISSUE_BY_ID[picks[0].id].zh} +${n1}，${data.ISSUE_BY_ID[picks[1].id].zh} +${need2}`)
			return
		}
		if (n1 < need1 || n2 < need2) { log(g, `[无效] 低于取得多数所需（${data.ISSUE_BY_ID[picks[0].id].zh} ≥${need1}，${data.ISSUE_BY_ID[picks[1].id].zh} ≥${need2}）`); return }
		if (n1 + n2 > avail) { log(g, `[无效] 可用影响力不足（需要 ${n1 + n2}，只有 ${avail}）`); return }
		apply_place(g, picks[0].id, n1)
		apply_place(g, picks[1].id, n2)
		finish_political(g, `放置影响力：${data.ISSUE_BY_ID[picks[0].id].zh} +${n1}，${data.ISSUE_BY_ID[picks[1].id].zh} +${n2}`)
	},
}

function apply_place(g, id, n) {
	const it = g.issues[id]
	const me = g.turnOwner
	it.inf[me] = (it.inf[me] || 0) + n
	g.infl[me].avail -= n
	log(g, `  · ${data.NATIONS[me].zh} 在 ${data.ISSUE_BY_ID[id].zh} 放置 ${n} 影响力`)
}

/* ---------- 回收 ---------- */
states.reclaim = {
	inactive: "等待对方回收…",
	prompt(res) {
		const r = game.reclaim
		const p = game.turnOwner
		res.prompt(`回收：影响力 ${r.inf}（最多 6）；耗尽区军队自动回收，可选择撤回已部署军队`)
		for (let n = 0; n <= Math.min(6, game.infl[p].exh); n++) res.action("set_inf", n)
		for (const reg in game.mil[p].dep) if (game.mil[p].dep[reg]) res.action("toggle_dep", reg)
		res.action("confirm")
		res.action("bail") // 常驻返回：confirm 前未执行任何回收
	},
	bail() {
		game.reclaim = null
		game.state = "turn"
		log(game, "[提示] 放弃本次回收，返回行动选择")
	},
	set_inf(n) { game.reclaim.inf = n },
	toggle_dep(reg) {
		const d = game.reclaim.dep
		const i = d.indexOf(reg)
		if (i >= 0) d.splice(i, 1); else d.push(reg)
	},
	confirm() {
		const p = game.turnOwner
		const r = game.reclaim
		if (r.inf + r.dep.length + game.mil[p].exh === 0) { log(game, "[无效] 请至少选择 1 项回收（影响力或军队）"); return }
		infl_gain(game, p, r.inf)
		const milBack = game.mil[p].exh
		game.mil[p].avail += milBack
		game.mil[p].exh = 0
		r.dep.forEach(function (reg) { delete game.mil[p].dep[reg]; game.mil[p].avail++ })
		log(game, `  · ${data.NATIONS[p].zh} 回收 ${r.inf} 影响力、${milBack + r.dep.length} 军队`)
		finish_political(game, "回收影响力/军队")
	},
}

function finish_political(g, what) {
	g.didPolitical = true
	log(g, `** ${data.NATIONS[g.turnOwner].zh} 完成政治行动：${what} **`)
	g.state = "turn"
}

/* ============================================================================
 *  二人局的美国（中立势力）政治行动 —— 规则书 §19.3
 *  由当前回合玩家操控：放置影响力（只放取得多数的最少值）/ 结算（不结算
 *  有利于操控者的议题）/ 回收（尽可能多，最多 6；操控者可回收等量）
 * ========================================================================== */
function us_need(g, id) {
	// 美国在该议题取得多数所需影响力：无人或美国已领先时只放 1（§19.3）
	const it = g.issues[id]
	let maxOther = 0
	for (const p in it.inf) if (p !== "US" && it.inf[p] > maxOther) maxOther = it.inf[p]
	const mine = it.inf.US || 0
	if (mine > maxOther) return 1
	return Math.max(1, maxOther - mine + 1)
}

function us_place_feasible(g) {
	const avail = g.infl.US.avail
	const list = g.table.concat(g.waiting)
	for (let i = 0; i < list.length; i++) {
		for (let j = i + 1; j < list.length; j++) {
			if (us_need(g, list[i]) + us_need(g, list[j]) <= avail) return true
		}
	}
	return false
}

/* 美国可结算的议题：美国有影响力、有领先者，且领先者不是操控者（§19.3） */
function us_settle_targets(g) {
	return g.table.filter(function (id) {
		const it = g.issues[id]
		if ((it.inf.US || 0) <= 0) return false
		const leader = issue_leader(g, id)
		return !!leader && leader !== g.turnOwner
	})
}

/* 美国行动结束：直接收尾本回合（usDone 已置位，end_turn 走真实切换） */
function finish_us(g) {
	g.usTurn = null
	end_turn(g)
}

states.us_act = {
	inactive: "等待美国政治行动…",
	prompt(res) {
		const g = game
		const ctl = (g.usTurn && g.usTurn.ctl) || g.turnOwner
		res.prompt(`美国政治行动（由 ${data.NATIONS[ctl].zh} 操控）：放置影响力 / 结算议题 / 回收影响力 三选一`)
		if (us_place_feasible(g)) res.action("us_place")
		us_settle_targets(g).forEach(function (id) { res.action("us_settle", id) })
		if (g.infl.US.exh > 0) res.action("us_reclaim")
		// 注意：prompt() 每次构建 view 都会执行，绝不能在这里写 log（会无限堆积）
		if (!res.actions.us_place && !res.actions.us_settle && g.infl.US.exh === 0) res.action("us_skip")
	},
	us_place() {
		game.usPlace = []
		game.state = "us_place_1"
	},
	us_settle(id) {
		const g = game
		if (g.table.indexOf(id) < 0) { log(g, "[无效] 该议题不在桌面"); return }
		if ((g.issues[id].inf.US || 0) <= 0) { log(g, "[无效] 美国在该议题没有影响力"); return }
		const leader = issue_leader(g, id)
		if (!leader || leader === g.turnOwner) { log(g, "[无效] 美国不结算有利于操控者的议题（§19.3）"); return }
		// v1.0.6：与 pol_settle 对齐——结算流程必抽事件卡，未知信息即将揭示，此后不可回撤。
		// 旧版这条路没有封存点，能撤回到 end_turn 之前、带着已看过的危机卡重选。
		sealUndo(g)
		const ctl = g.turnOwner
		g.turnOwner = "US" // 借美国身份走完结算第 1 步（影响力归属按结算方处理）
		// v1.0.6：§17.2.3 冲刺终点「不执行常规结算任何步骤、直接终局」——旧版美国路径漏了这条特判
		if (id === data.GAME_END_ID) { settle_game_end(g, id); g.turnOwner = ctl; return }
		start_settle(g, id)
		g.turnOwner = ctl
		if (g.decider === "US") g.decider = ctl // 美国无座位，由操控者代为选择
	},
	us_reclaim() {
		game.usRec = { own: 0 }
		game.state = "us_reclaim"
	},
	us_skip() {
		log(game, "[提示] 美国无合法政治行动（不能放置、不能结算、无可回收），本回合跳过")
		finish_us(game)
	},
}

states.us_place_1 = {
	inactive: "等待为美国放置影响力…",
	prompt(res) {
		const g = game
		res.prompt("美国放置影响力：选择第一个议题（必须共放两个议题且都取得多数；数量自动取“所需最少值”）")
		const list = g.table.concat(g.waiting)
		list.forEach(function (id) {
			const a = us_need(g, id)
			const ok = list.some(function (x) { return x !== id && a + us_need(g, x) <= g.infl.US.avail })
			if (ok) res.action("pick1", id)
		})
		res.action("bail")
	},
	bail() {
		game.usPlace = null
		game.state = "us_act"
		log(game, "[提示] 返回美国行动选择")
	},
	pick1(id) {
		if (game.table.indexOf(id) < 0 && game.waiting.indexOf(id) < 0) return
		game.usPlace = [id]
		game.state = "us_place_2"
	},
}

states.us_place_2 = {
	inactive: "等待为美国放置影响力…",
	prompt(res) {
		const g = game
		const a = g.usPlace[0]
		const na = us_need(g, a)
		res.prompt(`已选 ${data.ISSUE_BY_ID[a].zh}（将放 ${na}）。请选第二个议题（数量同样自动取最少）`)
		const list = g.table.concat(g.waiting)
		list.forEach(function (id) {
			if (id === a) return
			if (na + us_need(g, id) <= g.infl.US.avail) res.action("pick2", id)
		})
		res.action("bail")
	},
	bail() {
		game.usPlace = []
		game.state = "us_place_1"
		log(game, "[提示] 返回重新选择第一个议题")
	},
	pick2(id) {
		const g = game
		const a = g.usPlace[0]
		if (id === a) { log(g, "[无效] 不能对同一议题放置两次"); return }
		if (g.table.indexOf(id) < 0 && g.waiting.indexOf(id) < 0) return
		const na = us_need(g, a), nb = us_need(g, id)
		if (na + nb > g.infl.US.avail) { log(g, "[无效] 美国可用影响力不足"); return }
		g.issues[a].inf.US = (g.issues[a].inf.US || 0) + na
		g.issues[id].inf.US = (g.issues[id].inf.US || 0) + nb
		g.infl.US.avail -= na + nb
		log(g, `  · 美国 在 ${data.ISSUE_BY_ID[a].zh} 放置 ${na} 影响力`)
		log(g, `  · 美国 在 ${data.ISSUE_BY_ID[id].zh} 放置 ${nb} 影响力（均取取得多数的最少值）`)
		g.usPlace = null
		finish_us(g)
	},
}

states.us_reclaim = {
	inactive: "等待美国回收影响力…",
	prompt(res) {
		const g = game
		const n = Math.min(6, g.infl.US.exh)
		const cap = Math.min(n, g.infl[g.turnOwner].exh)
		res.prompt(`美国回收影响力 ${n} 个（必须尽可能多，上限 6）。${data.NATIONS[g.turnOwner].zh} 可同时回收自己的影响力，最多 ${cap} 个`)
		for (let k = 0; k <= cap; k++) res.action("own", k)
		res.action("confirm")
		res.action("bail")
	},
	bail() {
		game.usRec = null
		game.state = "us_act"
		log(game, "[提示] 返回美国行动选择")
	},
	own(k) { game.usRec.own = Number(k) },
	confirm() {
		const g = game
		const n = Math.min(6, g.infl.US.exh)
		infl_gain(g, "US", n)
		log(g, `  · 美国 回收 ${n} 影响力`)
		const own = (g.usRec && g.usRec.own) || 0
		if (own > 0) {
			infl_gain(g, g.turnOwner, own)
			log(g, `  · ${data.NATIONS[g.turnOwner].zh} 随美国一并回收 ${own} 影响力`)
		}
		g.usRec = null
		finish_us(g)
	},
}

/* ---------- 部署 ---------- */
/* 合法部署/移动目标（回合军事行动 + 会议事件额外部署共用）
 * 规则书 §11.1 Deploy：
 *   · 可用军队可放到区域轨道第 5-8 列空格（每区至多 1 支同一玩家的军队）
 *   · **已部署军队可同区换格，或调到另一个区域轨道**（同样结算列效果）
 *     英文原版："A Military Unit that is already Deployed in a Region can be
 *     moved to another space in that Region or another Region track with all
 *     appropriate Happiness and Influence affects."
 * move 参数为三段 src|dest|col（同区换格时 src===dest）。
 * 客户端两段式点选（点来源格 → 点目标格）依赖 view.active 的军队池，
 * 所以"谁的军队"必须与 view.active 一致——这正是会议事件额外部署要修的坑。 */
function deploy_options(g, p) {
	const out = { deploy: [], move: [] }
	const mil = g.mil[p]
	if (!mil) return out
	const avail = mil.avail
	const srcs = Object.keys(mil.dep).filter(function (r) { return mil.dep[r] })
	for (const rid of REGION_IDS) {
		for (let col = 5; col <= 8; col++) {
			if (is_occupied(g, rid, col)) continue
			if (mil.dep[rid]) {
				// 本区已有我军：只能同区换格
				if (mil.dep[rid] !== col) out.move.push(rid + "|" + rid + "|" + col)
			} else {
				// 该区没有我军：可用军队可直接部署
				if (avail > 0) out.deploy.push(rid + "|" + col)
				// 也可以把别的区域里那支调过来（规则书：or another Region track）
				srcs.forEach(function (src) { out.move.push(src + "|" + rid + "|" + col) })
			}
		}
	}
	return out
}

function is_occupied(g, rid, col) {
	for (const p in g.mil) if (g.mil[p].dep[rid] === col) return true
	return false
}
/* 部署效果（不含收尾）：把 1 支可用军队放到 rid 第 col 列 */
function do_deploy(g, p, rid, col) {
	const eff = data.TRACK.deploy[col]
	g.mil[p].avail--
	// 从场上移动（若原本已部署到别处）
	if (g.mil[p].dep[rid]) delete g.mil[p].dep[rid]
	g.mil[p].dep[rid] = col
	log(g, `  · ${data.NATIONS[p].zh} 部署军队到 ${region_zh(rid)} 第 ${col} 列`)
	if (eff.inf > 0) { infl_gain(g, p, Math.min(eff.inf, g.infl[p].exh)); log(g, `  · 回收 ${Math.min(eff.inf, g.infl[p].exh)} 影响力`) }
	if (eff.unhappy > 0) happy_add(g, p, -eff.unhappy)
	deploy_unrest(g, rid, col)
}

/* 移动效果（不含收尾）：把已部署军队从 src 挪到 rid 第 col 列（src===rid 为同区换格） */
function do_move(g, p, src, rid, col) {
	if (src !== rid) delete g.mil[p].dep[src]
	const eff = data.TRACK.deploy[col]
	g.mil[p].dep[rid] = col
	log(g, src !== rid
		? `  · ${data.NATIONS[p].zh} 把军队从 ${region_zh(src)} 调往 ${region_zh(rid)} 第 ${col} 列`
		: `  · ${data.NATIONS[p].zh} 在 ${region_zh(rid)} 内移动军队到第 ${col} 列`)
	if (eff.inf > 0) infl_gain(g, p, Math.min(eff.inf, g.infl[p].exh))
	if (eff.unhappy > 0) happy_add(g, p, -eff.unhappy)
	deploy_unrest(g, rid, col)
}

/* 军队落点右侧的动荡计数器被压回左侧 */
function deploy_unrest(g, rid, col) {
	const r = g.regions[rid]
	if (r.unrest >= col) {
		r.unrest = Math.max(1, col - 1)
		if (r.unrest <= r.keg) r.unrest = Math.min(8, r.keg + 1)
		log(g, `  · ${region_zh(rid)} 动荡被压回 → ${r.unrest}`)
	}
}

/* 回合内的军事部署（军事行动，计入 didMilitary） */
states.deploy_pick = {
	inactive: "等待对方部署…",
	prompt(res) {
		const p = game.turnOwner
		const opts = deploy_options(game, p)
		res.prompt(game.mil[p].avail > 0
			? "部署：选择区域轨道上的空格（第 5-8 列）；第 5-7 列立即获得影响力并损失幸福度"
			: "移动军队：已部署的军队可换格，也可移到另一个区域轨道（规则书 Deploy 条，同样结算列效果）")
		opts.deploy.forEach(function (a) { res.action("deploy", a) })
		opts.move.forEach(function (a) { res.action("move", a) })
		res.action("cancel")
	},
	deploy(arg) {
		const p = game.turnOwner
		const parts = String(arg).split("|")
		const rid = parts[0], col = Number(parts[1])
		if (!game.regions[rid] || col < 5 || col > 8) return
		if (game.mil[p].avail <= 0) { log(game, "[无效] 没有可用军队"); return }
		if (game.mil[p].dep[rid]) { log(game, "[无效] 该区域已有你的军队"); return }
		if (is_occupied(game, rid, col)) { log(game, "[无效] 该格已被占据"); return }
		do_deploy(game, p, rid, col)
		finish_military(game, p)
		if (game.didPolitical) log(game, "（政治行动已完成，可结束回合）")
	},
	move(arg) {
		const g = game
		const p = g.turnOwner
		const parts = String(arg).split("|")
		let src, rid, col
		if (parts.length >= 3) { src = parts[0]; rid = parts[1]; col = Number(parts[2]) }
		else { rid = parts[0]; col = Number(parts[1]); src = rid }   // 兼容旧的 rid|col
		if (!g.regions[rid] || col < 5 || col > 8) return
		if (!g.mil[p].dep[src]) { log(g, "[无效] 没有可移动的军队"); return }
		if (src !== rid && g.mil[p].dep[rid]) { log(g, "[无效] 该区域已有你的军队"); return }
		if (is_occupied(g, rid, col)) { log(g, "[无效] 该格已被占据"); return }
		do_move(g, p, src, rid, col)
		finish_military(g, p)
	},
	cancel() { game.state = "turn" },
}

/* ---------- 会议事件内的额外部署（E-45 下半）---------- */
/* 规则书 E-45 下半 "Take a Deploy action and then gain 1 Happiness."：
 * 会议事件在**结算议题第 2 步**当场执行（规则书 §8），所以这次部署当场出手、
 * 由**决定者本人**执行，用**他自己的**军队：可用军队可放到第 5-8 列空格；
 * 已部署军队可同区换格或调到另一区域轨道（规则书 §11.1）；完成后幸福度 +1。
 * 它是事件给的额外行动，**不占用本回合的军事行动**（既有房规）。
 * 打断—恢复范式（同 setup_pend_demob）：setup 后暂停步骤流，做完再 run_pend 续跑。 */
function setup_pend_deploy(g, st, p) {
	const who = p.decider || g.turnOwner
	const mil = g.mil[who]
	if (!mil) return false
	const opts = deploy_options(g, who)
	if (!opts.deploy.length && !opts.move.length) {
		// 既无可用军队也无已部署军队 → 无部署行动可执行，整个效果跳过
		return false
	}
	g.pendDeploy = { who: who }
	g.decider = who
	g.state = "pend_deploy"
	log(g, `  · 丘吉尔：${data.NATIONS[who].zh} 执行一次部署行动（额外行动，不占用军事行动）`)
	return true
}
function finish_pend_deploy(g) {
	const who = g.pendDeploy.who
	g.pendDeploy = null
	happy_add(g, who, 1)
	log(g, `  · 丘吉尔：额外部署完成，${data.NATIONS[who].zh} 幸福度 +1`)
	if (g.pend) {
		g.pend.i++               // 越过 deploy_bonus 本步（否则 run_pend 会重新执行它）
		g.decider = g.pend.decider  // 决定权交回会议事件决定者，后续步骤按原口径执行
	}
	run_pend(g)              // 恢复被打断的会议事件流程
}
states.pend_deploy = {
	inactive: "等待对方完成部署…",
	prompt(res) {
		const who = game.pendDeploy.who
		const opts = deploy_options(game, who)
		res.prompt(`丘吉尔：${data.NATIONS[who].zh} 执行一次部署行动——可用军队放到区域轨道第 5-8 列空格；已部署的军队可同区换格或调到另一区域轨道（规则书 §11.1）。完成后幸福度 +1。`)
		opts.deploy.forEach(function (a) { res.action("deploy", a) })
		opts.move.forEach(function (a) { res.action("move", a) })
	},
	deploy(arg) {
		const g = game
		const who = g.pendDeploy.who
		const parts = String(arg).split("|")
		const rid = parts[0], col = Number(parts[1])
		if (!g.regions[rid] || col < 5 || col > 8) return
		if (g.mil[who].avail <= 0) { log(g, "[无效] 没有可用军队"); return }
		if (g.mil[who].dep[rid]) { log(g, "[无效] 该区域已有你的军队"); return }
		if (is_occupied(g, rid, col)) { log(g, "[无效] 该格已被占据"); return }
		do_deploy(g, who, rid, col)
		finish_pend_deploy(g)
	},
	move(arg) {
		const g = game
		const who = g.pendDeploy.who
		const parts = String(arg).split("|")
		let src, rid, col
		if (parts.length >= 3) { src = parts[0]; rid = parts[1]; col = Number(parts[2]) }
		else { rid = parts[0]; col = Number(parts[1]); src = rid }
		if (!g.regions[rid] || col < 5 || col > 8) return
		if (!g.mil[who].dep[src]) { log(g, "[无效] 没有可移动的军队"); return }
		if (src !== rid && g.mil[who].dep[rid]) { log(g, "[无效] 该区域已有你的军队"); return }
		if (is_occupied(g, rid, col)) { log(g, "[无效] 该格已被占据"); return }
		do_move(g, who, src, rid, col)
		finish_pend_deploy(g)
	},
}

/* 军事动作收尾：回合内的部署/移动完成后记账并回到回合态 */
function finish_military(g, p) {
	g.didMilitary = true
	g.state = "turn"
}

/* ---------- 复员 ---------- */
states.demob_pick = {
	inactive: "等待对方复员…",
	prompt(res) {
		const p = game.turnOwner
		res.prompt("复员：选择一支军队；将放到编号最高的空格，获得对应幸福度")
		// 只在真有军队的来源上给按钮：否则点了无反应，AI/玩家都会卡在这一屏
		if (game.mil[p].avail > 0) res.action("demob_avail")
		if (game.mil[p].exh > 0) res.action("demob_exh")
		for (const rid in game.mil[p].dep) if (game.mil[p].dep[rid]) res.action("demob_dep", rid)
		res.action("cancel")
	},
	demob_avail() { do_demob(game, game.turnOwner, "avail", null) },
	demob_exh() { do_demob(game, game.turnOwner, "exh", null) },
	demob_dep(rid) { do_demob(game, game.turnOwner, "dep", rid) },
	cancel() { game.state = "turn" },
}

function do_demob(g, p, src, rid) {
	demob_unit(g, p, src, rid)
	// 只有玩家主动选择"复员"才消耗本回合军事行动；事件/危机强制复员不算（见 demob_unit 注释）
	g.didMilitary = true
	g.state = "turn"
}

/* 复员核心（供正常回合与事件步骤共用）：不放回状态机 */
function demob_unit(g, p, src, rid) {
	if (src === "avail" && g.mil[p].avail <= 0) return
	if (src === "exh" && g.mil[p].exh <= 0) return
	if (src === "dep" && !g.mil[p].dep[rid]) return
	// 找最高可用格
	let slot = null
	for (let i = 0; i < g.demob.length; i++) {
		if (!g.demob[i].by) { slot = g.demob[i]; break }
	}
	let gain = 1
	if (slot) { slot.by = p; gain = slot.n } else { g.demob.push({ n: 1, by: p }); gain = 1 }
	if (src === "avail") g.mil[p].avail--
	else if (src === "exh") g.mil[p].exh--
	else delete g.mil[p].dep[rid]
	log(g, `  · ${data.NATIONS[p].zh} 复员 1 支军队（${gain} 号格）`)
	happy_add(g, p, gain)
	// 注意：这里不能置 didMilitary。事件/危机（如福煦 E-9、列宁）会强制玩家复员，
	// 那是事件效果，不是该玩家的军事行动；只有 do_demob 才记账。
}

/* 事件步骤 q:"demob"（如列宁事件）：让指定玩家复员 1 支军队，完成后恢复被打断的步骤 */
function setup_pend_demob(g, st, p) {
	let who
	if (st.who === "each") who = (p.ctx && p.ctx.each) || g.turnOwner
	else if (st.who === "chosen") who = (p.ctx && p.ctx.chosen) || p.decider || g.turnOwner
	else if (!st.who || st.who === "self") who = p.decider || g.turnOwner
	else who = st.who
	const mil = g.mil[who]
	if (!mil) { log(g, `  · ${data.NATIONS[who].zh} 没有军队，该效果无效（§19.2）`); return false }
	let has = mil.avail > 0 || mil.exh > 0
	for (const rid in mil.dep) if (mil.dep[rid]) has = true
	if (!has) { log(g, `  · ${data.NATIONS[who].zh} 无军队可复员，跳过`); return false }
	g.pendDemob = { who: who }
	g.decider = who
	g.state = "pend_demob"
	return true
}

function finish_pend_demob(g, src, rid) {
	const who = g.pendDemob.who
	g.pendDemob = null
	demob_unit(g, who, src, rid)
	if (g.pend) g.pend.i++ // 越过 demob 本步（否则 run_pend 会重新执行它）
	run_pend(g) // 恢复被打断的事件 / each_player 步骤
}

states.pend_demob = {
	inactive: "等待对方复员…",
	prompt(res) {
		const p = game.pendDemob.who
		res.prompt("（事件）复员 1 支军队：选择来源；放到编号最高的空格，获得对应幸福度")
		if (game.mil[p].avail > 0) res.action("demob_avail")
		if (game.mil[p].exh > 0) res.action("demob_exh")
		for (const rid in game.mil[p].dep) if (game.mil[p].dep[rid]) res.action("demob_dep", rid)
	},
	demob_avail() { finish_pend_demob(game, "avail", null) },
	demob_exh() { finish_pend_demob(game, "exh", null) },
	demob_dep(rid) { finish_pend_demob(game, "dep", rid) },
}

/* ---------- 回合结束 ---------- */
function end_turn(g) {
	// 谈判提议只对当前这笔交易有效：回合结束未成交即失效（规则书 §16 首段）。
	// 必须放在最前面——二人局下面的美国政治行动分支会提前 return，写在那之后会漏掉。
	if (g.deal) {
		log(g, `【谈判】交易提议（${data.NATIONS[g.deal.from].zh} → ${data.NATIONS[g.deal.to].zh} ${g.deal.n}）随回合结束失效`)
		g.deal = null
	}
	// 二人局（§19.3）：玩家回合结束前必须为该玩家操控的美国执行一次政治行动
	if (g.scenario === "2p" && !g.usDone) {
		g.usDone = true
		g.usTurn = { ctl: g.turnOwner }
		g.decider = g.turnOwner
		g.state = "us_act"
		log(g, `** 美国政治行动（由 ${data.NATIONS[g.turnOwner].zh} 操控，属于本回合）：放置 / 结算 / 回收 三选一 **`)
		return
	}
	log(g, `—— ${data.NATIONS[g.turnOwner].zh} 回合结束 ——`)
	// 轮转 = "按顺时针交给下一位"（规则书 §回合顺序）：座位表就是这个环。
	// g.roles 的顺序**就是平台下发的座位顺序**（平台用 exports.roles() 建座位，players 消息按同序下发，
	// 侧栏也照这个顺序渲染），所以这里不需要也不应该写死"英→法→美→意"——写死会让环和玩家看到的座位对不上。
	// 起点由 setup 随机决定（规则书 Setup：Randomly determine a starting Active Player），
	// 等价于把座位环整体旋转，国家先后本身没有含义。verify_core §15 有对应守卫断言。
	const i = g.roles.indexOf(g.turnOwner)
	g.turnOwner = g.roles[(i + 1) % g.roles.length]
	g.turn++
	g.didPolitical = false
	g.didMilitary = false
	g.decider = null
	g.usDone = false
	g.usTurn = null
	g.state = "turn"
	// §20.4：你的势力回合开始时，若势力值唯一最高（且三方都控制至少 1 个议题）得 1 分；
	// 达到目标分立即胜利（§20.10）
	if (g.solo20) solo_turn_start(g)
	if (g.state === "game_over") return
	log(g, `第 ${g.turn} 回合 · ${data.NATIONS[g.turnOwner].zh} 行动`)
	// 回退（房规）：记录新回合开始的快照（干净态、未行动前）——REWIND_KEEP 裁尾
	recordTurnStart(g)
}

/* ============================================================================
 *  结算议题（5 步）
 * ========================================================================== */
/* §17.2 冲刺终点：只判控制者 → 拿走 7 分 → 立即终局。
 * 「不执行常规结算的任何步骤」——影响力留在卡上、不抽事件、不推进/补充议题。 */
function settle_game_end(g, id) {
	const ctrl = issue_leader(g, id)
	const it = g.issues[id]
	log(g, `** ${data.NATIONS[g.turnOwner].zh} 结算议题：${data.ISSUE_BY_ID[id].zh}（控制方：${ctrl ? data.NATIONS[ctrl].zh : "无"}）**`)
	it.opt = 0
	it.ctrl = ctrl
	it.settled = true
	if (ctrl && g.settled[ctrl]) g.settled[ctrl].push(id)
	const tbl = g.table.indexOf(id)
	if (tbl >= 0) g.table.splice(tbl, 1)
	log(g, `  · 冲刺终点被结算，直接进入终局计分（§17.2.3：不执行常规结算步骤）`)
	finish_game(g, "rush")
}

function start_settle(g, id) {
	const it = g.issues[id]
	const ctrl = issue_leader(g, id)
	g.settle = {
		issue: id,
		controller: ctrl,
		settler: g.turnOwner,
		option: null,
		phase: "option",
		gainedUnrest: {}, // Ida Tarbell 用
		// §20：结算者是 bot 时，事件执行/推进/补充议题走官方单人规则（玩家决定或机械执行）
		soloBot: !!(g.solo20 && g.bots.indexOf(g.turnOwner) >= 0),
	}
	log(g, `** ${data.NATIONS[g.turnOwner].zh} 结算议题：${data.ISSUE_BY_ID[id].zh}（控制方：${ctrl ? data.NATIONS[ctrl].zh : "无"}）**`)
	// 影响力处理
	for (const p in it.inf) {
		const n = it.inf[p]
		if (!n) continue
		if (p === ctrl) { g.infl[p].exh += n; log(g, `  · ${data.NATIONS[p].zh} 的 ${n} 影响力进入耗尽区`) }
		else if (p === g.turnOwner) { g.infl[p].avail += n; log(g, `  · ${data.NATIONS[p].zh}（结算方）收回 ${n} 影响力`) }
		else {
			const half = Math.floor(n / 2)
			g.infl[p].exh += half
			g.infl[p].avail += n - half
			log(g, `  · ${data.NATIONS[p].zh}：${half} 进入耗尽区，${n - half} 收回`)
		}
	}
	it.inf = {}
	// 控制方若是本局可操作玩家（在 g.roles 中，含 AI 玩家/bot）则亲自选；
	// 否则（§19.3 二人局美国中立、或日本/意大利等非玩家方控制、或无人控制）→ 由结算方（主动玩家）代选
	const ctrlPlayable = ctrl && g.roles.indexOf(ctrl) >= 0
	g.decider = ctrlPlayable ? ctrl : g.turnOwner
	g.state = "settle_option"
}

states.settle_option = {
	inactive: "等待选择议题选项…",
	prompt(res) {
		const id = game.settle.issue
		const def = data.ISSUE_BY_ID[id]
		const ctrl = game.settle.controller
		if (game.decider === ctrl) {
			res.prompt(`${data.NATIONS[game.decider].zh} 控制 ${def.zh}：请选择一个选项`)
		} else if (ctrl) {
			res.prompt(`${data.NATIONS[ctrl].zh}（非操作方）控制的 ${def.zh}，由你（${data.NATIONS[game.decider].zh}）代选一个选项`)
		} else {
			res.prompt(`${def.zh} 暂无人控制，由你（${data.NATIONS[game.decider].zh}）选择一个选项`)
		}
		def.options.forEach(function (o, i) { res.action("pick_option", i) })
	},
	pick_option(i) {
		const g = game
		const id = g.settle.issue
		const def = data.ISSUE_BY_ID[id]
		const opt = def.options[i]
		if (!opt) return
		g.settle.option = i
		g.issues[id].opt = i
		g.issues[id].ctrl = g.settle.controller
		g.issues[id].settled = true
		if (g.settle.controller && g.settled[g.settle.controller]) g.settled[g.settle.controller].push(id)
		const tbl = g.table.indexOf(id)
		if (tbl >= 0) g.table.splice(tbl, 1)
		log(g, `  · 选择【${opt.label}】`)
		if (hasAnyOwnerEff(opt.eff)) {
			// 含"英/美任选"标记：先让选选项的玩家决定国旗归属，再应用剩余效果并进入事件步骤
			start_naval_ask(g, id, Number(i), "settle")
			return
		}
		apply_issue_effects(g, id, opt.eff)
		// 冲刺终点：立即终局
		if (id === data.GAME_END_ID) {
			finish_game(g, "rush")
			return
		}
		g.settle.phase = "event"
		g.decider = resolve_event_decider(g)
		g.state = "settle_event"
	},
}

function apply_issue_effects(g, id, effs, anyOwner) {
	effs.forEach(function (e) {
		if (e.t === "unrest") {
			unrest_add(g, e.r, e.n)
			if (e.n > 0) g.settle.gainedUnrest[e.r] = (g.settle.gainedUnrest[e.r] || 0) + e.n
		} else if (e.t === "happy") {
			happy_add(g, e.p, e.n)
		} else if (e.t === "strat") {
			let who = e.who
			if (who === "ANY") {
				// 规则书：海军/帝国图标带国旗，部分海军图标允许玩家在英国/美国之间选择（选对国旗）。
				// anyOwner = 选择步骤（states.pick_naval）给出的归属；兜底保留旧的自动判断
				who = anyOwner || (g.decider === "US" ? "US" : "UK")
			}
			g.issues[id].strat.push({ t: e.s, n: who || null })
			log(g, `  · 放置战略标记：${data.STRAT[e.s].zh}${who ? "（" + data.NATIONS[who].zh + "）" : ""}`)
		}
	})
}

/* 选项里是否含"英/美任选"的战略标记（NV:ANY / EM:ANY）——需要在应用效果前插入选择步骤 */
function hasAnyOwnerEff(effs) {
	return (effs || []).some(function (e) { return e.t === "strat" && e.who === "ANY" })
}

/* 进入"选择海军标记归属"步骤（正常结算与起义重结算共用） */
function start_naval_ask(g, id, idx, mode) {
	g.navalAsk = { id: id, idx: idx, mode: mode }
	g.state = "pick_naval"
}

states.pick_naval = {
	inactive: "等待选择海军标记归属…",
	prompt(res) {
		const g = game
		const ask = g.navalAsk
		const opt = ask && data.ISSUE_BY_ID[ask.id] && data.ISSUE_BY_ID[ask.id].options[ask.idx]
		res.prompt(`选项【${opt ? opt.label : "?"}】可放置英国或美国的海军标记——请选择归属（旗标须带正确国旗）`)
		res.action("naval_owner", "UK")
		res.action("naval_owner", "US")
	},
	naval_owner(p) {
		const g = game
		const ask = g.navalAsk
		if (!ask) return log(g, "[无效] 没有待选择的海军标记")
		if (p !== "UK" && p !== "US") return log(g, "[无效] 只能选择英国或美国")
		g.navalAsk = null
		const opt = data.ISSUE_BY_ID[ask.id].options[ask.idx]
		log(g, `  · 海军标记归属：${data.NATIONS[p].zh}`)
		apply_issue_effects(g, ask.id, opt.eff, p)
		if (ask.mode === "uprising") {
			check_strategy_pick(g)
			finish_region_uprising(g)
			return
		}
		// 正常结算：冲刺终点立即终局，否则进入会议事件步骤
		if (ask.id === data.GAME_END_ID) {
			finish_game(g, "rush")
			return
		}
		g.settle.phase = "event"
		g.decider = resolve_event_decider(g)
		g.state = "settle_event"
	},
}

function resolve_event_decider(g) {
	// §20.6.2：官方单人局——即使议题由 bot 结算，会议事件也由玩家决定执行
	if (g.solo20) return g.solo20.me
	if (!g.eventTable) return g.turnOwner
	// §19.3：美国没有座位，它控制的事件由当前回合玩家代决（影响力仍归美国）
	if (g.eventTableCube === "US") return g.turnOwner
	if (g.eventTableCube) return g.eventTableCube
	return g.turnOwner
}

/* 第 2 步：会议事件 */
states.settle_event = {
	inactive: "等待会议事件结算…",
	prompt(res) {
		const g = game
		if (!g.eventTable) {
			res.prompt("桌面上没有事件卡，跳过会议事件")
			res.action("skip")
			return
		}
		const def = data.EVENT_BY_ID[g.eventTable]
		// §20.6.2：单人局里即使议题由 bot 结算，可选事件也「必须执行，没有选择余地」
		const forced = !!(g.solo20 && g.settle && g.settle.soloBot)
		res.prompt(`会议事件：${def.zh} —— ${data.stepsText(def.conf.steps) || "无效果"}${forced && def.conf.opt ? "（§20.6.2 必须执行）" : ""}`)
		// 规则书 STEP 2e：标 Optional 的事件可执行可不执行；未标的必须执行
		res.action("do_event")
		if (def.conf.opt && !forced) res.action("skip")
	},
	do_event() {
		const g = game
		const def = data.EVENT_BY_ID[g.eventTable]
		// 可选事件的代价/效果
		start_steps(g, def.conf.steps, g.decider, "after_event")
	},
	skip() {
		const g = game
		if (g.solo20 && g.settle && g.settle.soloBot) {
			return log(g, "[无效] §20.6.2：bot 结算议题时，可选会议事件必须执行")
		}
		finish_event_card(g)
		g.settle.phase = "advance"
		g.state = "advance_issue"
		g.decider = soloFlowDecider(g)
	},
}

function finish_event_card(g) {
	if (g.eventTable) {
		g.eventDiscard.push(g.eventTable)
		log(g, `  · 事件卡 ${data.EVENT_BY_ID[g.eventTable].zh} 弃置`)
		if (g.eventTableCube) { g.infl[g.eventTableCube].exh += 1; g.eventTableCube = null }
		g.eventTable = null
	}
}

/* 第 3 步：从等候室推进议题与事件 */
states.advance_issue = {
	inactive: "等待推进议题…",
	prompt(res) {
		const g = game
		let ids = g.waiting.slice()
		let txt = "步骤 3：从等候室选择 1 个议题移到桌面"
		// §20.6.3：bot 结算时推进对象受官方优先级约束（领先的 → 无影响力的 → 玩家任选）
		if (g.solo20 && g.settle && g.settle.soloBot) {
			ids = soloBotAdvanceOptions(g)
			txt = "步骤 3（bot 结算 §20.6.3）：选择从等候室推进的议题"
		}
		res.prompt(txt)
		ids.forEach(function (id) { res.action("adv_issue", id) })
	},
	adv_issue(id) {
		const g = game
		const i = g.waiting.indexOf(id)
		if (i < 0) return
		g.waiting.splice(i, 1)
		if (g.table.length >= 2) { log(g, "[提示] 桌面已满，仍放入（桌面应保持 2 张）") }
		g.table.push(id)
		log(g, `  · ${data.ISSUE_BY_ID[id].zh} 从等候室移到桌面`)
		g.state = "advance_event"
	},
}

states.advance_event = {
	inactive: "等待推进事件…",
	prompt(res) {
		const g = game
		if (!g.eventWaiting.length) {
			res.prompt("等候室没有事件卡")
			res.action("skip_adv_event")
			return
		}
		res.prompt("步骤 3：从等候室选择 1 张事件卡移到桌面（可选择放置 1 个影响力以控制它）")
		g.eventWaiting.forEach(function (id) { res.action("adv_event", id) })
	},
	adv_event(id) {
		const g = game
		const i = g.eventWaiting.indexOf(id)
		if (i < 0) return
		g.eventWaiting.splice(i, 1)
		g.eventTable = id
		log(g, `  · 事件卡 ${data.EVENT_BY_ID[id].zh} 移到桌面`)
		const def = data.EVENT_BY_ID[id]
		// §20.6.4：bot 结算时事件由玩家决定结果，不放置影响力控制事件
		const noInf = g.solo20 && g.settle && g.settle.soloBot
		if (def.inf && !noInf) { g.state = "adv_event_inf" }
		else { g_settle_next(g) }
	},
	skip_adv_event() { g_settle_next(game) },
}

/* §19.3：若本次议题由美国结算，控制事件的那 1 个影响力来自**美国**的可用池
 * （决定权仍归操控玩家——见 resolve_event_decider 对 US 的转交） */
function event_cube_owner(g) {
	if (g.scenario === "2p" && g.settle && g.settle.settler === "US" && g.infl.US) return "US"
	return g.turnOwner
}
states.adv_event_inf = {
	inactive: "等待事件控制权决定…",
	prompt(res) {
		const g = game
		const who = event_cube_owner(g)
		res.prompt(`是否为 ${data.EVENT_BY_ID[g.eventTable].zh} 放置 1 个影响力以控制它？（来自 ${data.NATIONS[who].zh} 的可用区）`)
		if (g.infl[who].avail > 0) res.action("place_inf")
		res.action("no_inf")
	},
	place_inf() {
		const g = game
		const who = event_cube_owner(g)
		if (g.infl[who].avail <= 0) return log(g, "[无效] 可用影响力不足")
		g.infl[who].avail -= 1
		g.eventTableCube = who
		log(g, `  · ${data.NATIONS[who].zh} 放置 1 影响力控制事件`)
		g_settle_next(g)
	},
	no_inf() { g_settle_next(game) },
}

function g_settle_next(g) {
	// §20.6.5：bot 结算时补充议题是机械动作（牌库顶 1 进等候室、1 进弃牌堆），不让玩家选
	if (g.solo20 && g.settle && g.settle.soloBot) { soloBotReplenish(g); return }
	g.settle.phase = "add_issue"
	g.state = "add_issue"
	g.decider = null
}

/* 第 4 步：向等候室补充议题 */
states.add_issue = {
	inactive: "等待补充议题…",
	prompt(res) {
		const g = game
		// §17.1：只有「需要从牌库取牌而取不出」才终局——牌库空但弃牌堆还有牌时，
		// 仍可走第 4 步 a（从弃牌堆取），不算结束。
		res.prompt(g.deck.length >= 2
			? "步骤 4：从弃牌堆顶取（0 影响力）或从牌库抽 2 选 1"
			: "步骤 4：牌库已空，只能从弃牌堆取")
		// 牌库不足 2 张时「抽二选一」不可用（凑不齐两张）
		if (g.deck.length >= 2) res.action("draw_two")
		// v1.0.6：弃牌堆只有 0 号位免费，其余每张付 1 影响力——付不起的档位不要下发
		// （旧版 avail=0 也暴露"取 2 张"，点了只回一句 [无效]，界面像卡住）
		const avail = (g.infl[g.turnOwner] || {}).avail || 0
		const n = Math.min(3, g.discard.length, avail + 1)
		for (let i = 0; i < n; i++) {
			res.action("from_discard", i)
		}
		// 牌库与弃牌堆都取不出牌 → 牌库已空，终局（§17.1）
		if (!res.actions.draw_two && !res.actions.from_discard) res.action("deck_empty")
	},
	from_discard(i) {
		const g = game
		if (i >= g.discard.length) return
		const cost = i
		if (g.infl[g.turnOwner].avail < cost) { log(g, `[无效] 需要 ${cost} 影响力`); return }
		if (cost > 0) { infl_exhaust(g, g.turnOwner, cost); log(g, `  · 支付 ${cost} 影响力从弃牌堆取牌`) }
		const id = g.discard.splice(i, 1)[0]
		g.waiting.push(id)
		log(g, `  · ${data.ISSUE_BY_ID[id].zh} 从弃牌堆进入等候室`)
		after_add_issue(g)
	},
	draw_two() {
		const g = game
		if (g.deck.length < 2) { log(g, "[无效] 牌库不足 2 张"); return }
		sealUndo(g)   // 牌库顶 2 张即将翻开——未知信息
		g.addTwo = [g.deck.shift(), g.deck.shift()]
		g.state = "add_issue_pick"
	},
	deck_empty() {
		log(game, game.deck.length
			? `牌库仅剩 ${game.deck.length} 张、弃牌堆为空，无法补充议题`
			: "牌库与弃牌堆均已空，游戏结束")
		finish_game(game, "deck")
	},
}

states.add_issue_pick = {
	inactive: "等待选择议题…",
	prompt(res) {
		res.prompt("从抽到的两张中选 1 张进入等候室，另一张进弃牌堆")
		game.addTwo.forEach(function (id) { res.action("choose", id) })
	},
	choose(id) {
		const g = game
		const i = g.addTwo.indexOf(id)
		if (i < 0) return
		const other = g.addTwo[1 - i]
		g.waiting.push(id)
		g.discard.unshift(other)
		log(g, `  · ${data.ISSUE_BY_ID[id].zh} 进入等候室；${data.ISSUE_BY_ID[other].zh} 进入弃牌堆`)
		g.addTwo = null
		after_add_issue(g)
	},
}

function after_add_issue(g) {
	// 若游戏结束卡被弃置，需换回（打牌规则：抽到即必须放入等候室）
	if (g.discard.indexOf(data.GAME_END_ID) >= 0) {
		log(g, "  · 冲刺终点被弃置，需与等候室中的议题交换")
		const i = g.discard.indexOf(data.GAME_END_ID)
		const w = g.waiting.pop()
		g.discard.splice(i, 1, w)
		g.waiting.push(data.GAME_END_ID)
	}
	g.settle.phase = "draw_event"
	g.state = "draw_event"
}

/* 第 5 步：抽事件卡 → 危机 */
states.draw_event = {
	inactive: "等待抽取事件卡…",
	prompt(res) { res.prompt("步骤 5：抽取事件卡并立即执行危机"); res.action("draw") },
	draw() {
		const g = game
		if (!g.eventDeck.length) {
			if (!g.eventDiscard.length) { log(g, "事件牌库与弃牌堆均为空"); after_crisis(g); return }
			g.eventDeck = shuffle(g.eventDiscard.slice(), g)
			g.eventDiscard = []
			log(g, "  · 事件弃牌堆洗回牌库")
		}
		const id = g.eventDeck.shift()
		g.eventWaiting.push(id)
		g.crisisCard = id
		log(g, `  · 抽到事件卡 ${data.EVENT_BY_ID[id].zh}，执行危机：${data.CRISIS_ZH[data.EVENT_BY_ID[id].crisis.kind] || data.EVENT_BY_ID[id].crisis.kind}`)
		start_crisis(g, id)
	},
}

function start_crisis(g, id) {
	const def = data.EVENT_BY_ID[id]
	const c = def.crisis
	const steps = crisis_steps(g, c)
	if (!steps.length) { after_crisis(g); return }
	start_steps(g, steps, g.turnOwner, "after_crisis")
}

function crisis_steps(g, c) {
	const st = []
	switch (c.kind) {
		case "uprising":
			st.push({ q: "uprising", r: null, mod: c.mod || 0 })
			break
		case "speech":
			if (c.effect === "remove_settled") st.push({ q: "unrest_settled", n: -(c.n || 1) })
			else if (c.effect === "add_settled") st.push({ q: "unrest_settled", n: (c.n || 1) })
			else if (c.effect === "happy_per_deployed") st.push({ q: "happy_per_deployed", n: c.n || -1 })
			break
		case "scandal":
			if (c.effect === "all_deployed_exhaust") st.push({ q: "mil_to_exhausted", scope: "all", every: true })
			else if (c.effect === "happy_per_deployed") st.push({ q: "happy_per_deployed", n: c.n || -1 })
			else if (c.effect === "uprising_or_unrest") st.push({ q: "uprising", r: null, ifNone: [{ q: "unrest", r: "checked", n: 1 }] })
			break
		case "famine":
			st.push({ q: "unrest", r: "random", n: c.n || 2 })
			break
		case "civilwar":
			st.push({ q: "keg", r: "random", n: c.n || 1 })
			break
		case "rebellion":
			st.push({ q: "uprising", r: "settled" })
			break
		case "strike":
			if (c.effect === "controller_happy") st.push({ q: "controller_happy", n: c.n || -1 })
			else if (c.effect === "happy_per_deployed") st.push({ q: "happy_per_deployed", n: c.n || -1 })
			break
		case "disaster":
			st.push({ q: "unrest", r: "random", n: c.n || 2 })
			break
		case "rights":
			if (c.effect === "happy_per_deployed") st.push({ q: "happy_per_deployed", n: c.n || -1 })
			else if (c.effect === "controller_happy") st.push({ q: "controller_happy", n: c.n || -1 })
			break
		case "suffragettes":
			st.push({ q: "most_issues_exhaust", n: 2 })
			break
		case "relief":
			if (c.effect === "remove_keg_random") st.push({ q: "keg", r: "random", n: -(c.n || 1) })
			else if (c.effect === "remove_unrest_random") st.push({ q: "unrest", r: "random", n: -(c.n || 1) })
			break
		case "gossip":
			if (c.effect === "recover_all") st.push({ q: "recover_all", n: c.n || 4 })
			else if (c.effect === "all_deployed_exhaust") st.push({ q: "mil_to_exhausted", scope: "all", every: true })
			break
		case "maneuvers":
			st.push({ q: "mil_available_optional" })
			break
	}
	return st
}

function after_crisis(g) {
	g.crisisCard = null
	g.settle = null
	// 危机内的起义走"步骤流 + pend"路径，finish_all_uprisings 不会调用 after_uprising，
	// g.uprising 因此会留在存档里（棋盘会继续显示上一场起义的状态）——v1.0.5 清掉
	g.uprising = null
	g.decider = null
	g.state = "turn"
	log(g, `** 结算完成 **`)
	if (g.didMilitary) { /* 保留 */ }
	// 若政治与军事都完成，可结束回合；否则等待玩家选择
	// v1.0.6：二人局里由"美国政治行动"发起的结算，走完就代表美国行动结束 → 直接收尾本回合。
	// 旧版回到 turn 态等玩家再点一次「结束回合」（usDone 已置位，界面只剩这一个按钮）。
	if (g.scenario === "2p" && g.usTurn && g.state === "turn") { finish_us(g); return }
}

/* ============================================================================
 *  事件步骤 q:"return_waiting"（E-6 爱德华·豪斯）
 *  卡面原文：Return all influence on ONE Waiting Room Issue to each affected
 *  player's Available. —— "ONE" 由**事件决定者**选（卡面无「选择玩家」字样，
 *  故不额外选人；决定者 = 放影响力控制事件者，否则回合主人，solo20 为玩家）。
 *  影响力按国家**各自**回到自己 avail（不是全给执行者）。
 * ========================================================================== */
/* 候选：等候室里"有影响力"的议题（无影响力的没有可归还的东西，不进候选） */
function wait_pick_options(g) {
	const ids = []
	g.waiting.forEach(function (id) {
		const it = g.issues[id]
		if (!it || !it.inf) return
		let n = 0
		for (const q in it.inf) if (it.inf[q] > 0) n += it.inf[q]
		if (n > 0) ids.push(id)
	})
	return ids
}
/* 兜底用：影响力总数最多的一张（旧行为） */
function best_return_issue(g) {
	let best = null, bestN = 0
	wait_pick_options(g).forEach(function (id) {
		let n = 0
		for (const q in g.issues[id].inf) n += (g.issues[id].inf[q] || 0)
		if (n > bestN) { bestN = n; best = id }
	})
	return best
}
/* 把该议题上的影响力逐国搬回可用区 */
function do_return_waiting(g, id) {
	const it = g.issues && g.issues[id]
	if (!it || !it.inf) return
	const parts = []
	for (const q in it.inf) {
		const n = it.inf[q] || 0
		if (n <= 0) { it.inf[q] = 0; continue }
		if (g.infl[q]) g.infl[q].avail += n   // 残缺存档守卫：该国不在本局则不结算
		parts.push((data.NATIONS[q] ? data.NATIONS[q].zh : q) + " " + n)
		it.inf[q] = 0
	}
	const nm = data.ISSUE_BY_ID[id] ? data.ISSUE_BY_ID[id].zh : id
	log(g, `  · 等候室《${nm}》上的影响力全部归还可用区（${parts.join(" / ") || "无"}）`)
}
/* 打断步骤流让决定者单选；返回 true = 已进入交互，false = 直接继续往下跑 */
function setup_wait_pick(g, st, p) {
	const ids = wait_pick_options(g)
	if (!ids.length) {
		log(g, "  · 等候室没有带影响力的议题，本效果无效")
		return false
	}
	// 唯一合法答案：不必再点一次（决定者没有可权衡的余地）
	if (ids.length === 1) {
		do_return_waiting(g, ids[0])
		return false
	}
	g.waitPick = { ids: ids.slice(), by: p.decider }
	g.decider = p.decider
	g.state = "wait_pick"
	return true
}
states.wait_pick = {
	inactive: "等待选择归还影响力的议题…",
	prompt(res) {
		const g = game
		res.prompt("归还影响力：选择 1 张等候室议题（其上所有影响力分别回到各国可用区）")
		;(g.waitPick ? g.waitPick.ids : []).forEach(function (id) { res.action("return_issue", id) })
	},
	return_issue(id) {
		const g = game
		const wp = g.waitPick
		if (!wp || wp.ids.indexOf(id) < 0) { log(g, "[无效] 该议题不在本次候选中"); return }
		g.waitPick = null
		do_return_waiting(g, id)
		const parent = g.pend
		if (parent) {
			g.decider = parent.decider
			parent.i++            // 越过 return_waiting 本步（否则 run_pend 会重复执行）
			run_pend(g)           // 恢复被打断的事件步骤流
		} else {
			g.decider = g.turnOwner
			g.state = "turn"
		}
	},
}

/* ============================================================================
 *  机动危机（E-44/E-45/E-46）：从执行者起，每名玩家「可」将 1 支已部署或耗尽区
 *  军队移回可用区。卡面原文「可」（可选）且涵盖「已部署或耗尽区」，故改为按玩家
 *  依次交互选择（是否执行 + 选择对象），不再强制无条件撤军。
 * ========================================================================== */
function setup_mil_recall(g, parent) {
	// 「从执行者开始」：执行者 = 抽卡并执行本次危机的回合主人（危机在第 5 步抽卡时结算）
	let start = g.roles.indexOf(g.turnOwner)
	if (start < 0) start = 0
	const queue = []
	for (let i = 0; i < g.roles.length; i++) queue.push(g.roles[(start + i) % g.roles.length])
	g.milRecall = { queue: queue, parent: parent, who: null, opts: null }
	next_mil_recall(g)
}
function next_mil_recall(g) {
	const mr = g.milRecall
	if (!mr.queue.length) {
		const parent = mr.parent
		g.milRecall = null
		g.pend = parent
		if (parent) { parent.i++; run_pend(g) }
		else { g.state = "turn" }
		return
	}
	const who = mr.queue.shift()
	const mil = g.mil[who]
	const hasUnit = (mil.exh > 0) || Object.keys(mil.dep).some(function (r) { return mil.dep[r] })
	if (!hasUnit) {
		log(g, `  · ${data.NATIONS[who].zh} 无军队，跳过危机机动`)
		next_mil_recall(g)
		return
	}
	const opts = []
	for (const rid in mil.dep) if (mil.dep[rid]) opts.push({ arg: "dep:" + rid, label: `移回 ${region_zh(rid)} 的 1 支部署军队`, src: "dep", rid: rid })
	if (mil.exh > 0) opts.push({ arg: "exh", label: "移回 1 支耗尽区军队", src: "exh" })
	opts.push({ arg: "skip", label: "跳过（不执行）", src: null })
	mr.who = who
	mr.opts = opts
	g.decider = who
	g.state = "mil_recall"
}
states.mil_recall = {
	inactive: "等待其他玩家依次决定…",
	prompt(res) {
		const mr = game.milRecall
		if (!mr || !mr.opts) return
		const who = mr.who
		// 机动危机由 E-44 顾维钧 / E-45 丘吉尔 / E-46 布尔什维克威胁共用：
		// 提示语取当前事件卡名，取不到（或非危机流程）回退中性名「军事演习危机」
		const cid = game.crisisCard
		const cdef = (cid && data.EVENT_BY_ID) ? data.EVENT_BY_ID[cid] : null
		const title = (cdef && cdef.zh) || "军事演习危机"
		res.prompt(`${title}（机动）：${data.NATIONS[who].zh} 是否将 1 支军队移回可用区？`)
		mr.opts.forEach(function (o) { res.action("recall", o.arg) })
	},
	recall(arg) {
		const g = game
		const mr = g.milRecall
		if (!mr || !mr.opts) return
		const who = mr.who
		const o = mr.opts.filter(function (x) { return x.arg === arg })[0]
		if (!o) return
		if (!o.src) {
			log(g, `  · ${data.NATIONS[who].zh} 跳过危机机动（不执行）`)
			next_mil_recall(g)
			return
		}
		if (o.src === "dep") {
			// dep[rid] 存的是**列号**（5-8），每区至多 1 支 → 整条删除即可
			delete g.mil[who].dep[o.rid]
			g.mil[who].avail++
			log(g, `  · ${data.NATIONS[who].zh} 把 ${region_zh(o.rid)} 的 1 支部署军队移回可用区`)
		} else if (o.src === "exh") {
			g.mil[who].exh--
			g.mil[who].avail++
			log(g, `  · ${data.NATIONS[who].zh} 把 1 支耗尽区军队移回可用区`)
		}
		next_mil_recall(g)
	},
}

/* ============================================================================
 *  步骤执行器（事件/危机通用）
 * ========================================================================== */
/* 该区域所有议题上是否有某种战略标记（E-27 的条件起义判定） */
function region_has_token(g, region, token) {
	for (const id in g.issues) {
		const def = data.ISSUE_BY_ID[id]
		if (!def || def.region !== region) continue
		if ((g.issues[id].strat || []).some(function (s) { return s.t === token })) return true
	}
	return false
}

function start_steps(g, steps, decider, after) {
	// §20.6.2/6：官方单人局——事件与危机的执行决定都由玩家做（即使议题由 bot 结算）
	if (g.solo20) decider = g.solo20.me
	g.pend = { steps: steps.slice(), i: 0, decider: decider, after: after, ctx: {} }
	g.decider = decider
	run_pend(g)
}

function run_pend(g) {
	const p = g.pend
	while (p && p.i < p.steps.length) {
		const st = p.steps[p.i]
		if (st.q === "choice") { setup_choice(g, st); return }
		if (st.q === "pick_player") { setup_pick_player(g, st); return }
		if (st.q === "each_player") { setup_each(g, st); return }
		// 事件步骤 q:"demob"：有兵则进入复员选择并暂停流程；无兵落到 apply_step 跳过
		if (st.q === "demob") { if (setup_pend_demob(g, st, p)) return }
		if (st.q === "uprising") { start_uprising(g, st); return }
		// E-35 罗伯特·博登（会议事件，可选）：支付 2 影响力，从**任意**区域移除 1 个火药桶。
		// 旧实现在 apply_step 里自动挑"火药桶最多"的区域、玩家没有选择权（卡面是 any Region）。
		// 复用 choice 机制：选项里带子步骤（keg -1），代价不足由 setup_choice 统一跳过。
		if (st.q === "remove_keg_choose") {
			const kegs = REGION_IDS.filter(function (rid) { return g.regions[rid].keg > 0 })
			if (!kegs.length) { log(g, "  · 场上没有火药桶，该效果跳过"); p.i++; continue }
			setup_choice(g, {
				prompt: `支付 ${st.cost} 影响力：选择要移除 1 个火药桶的区域`,
				cost: { infl: st.cost },
				options: kegs.map(function (rid) {
					return { label: region_zh(rid), steps: [{ q: "keg", r: rid, n: -1 }] }
				}),
			})
			return
		}
		// E-27 会议事件（有条件起义）：判定必须在 run_pend 里拦截——
		// 若落到 apply_step 里 start_uprising 后 return，调用方仍会 p.i++ 把剩余步骤跑完、
		// 最后 after_steps 把 state 覆写成 advance_issue —— 起义交互整个被冲掉（v1.0.5 修）
		if (st.q === "cond_uprising") {
			if (region_has_token(g, st.region, st.token)) {
				log(g, `  · ${region_zh(st.region)} 议题上已有「${(data.STRAT[st.token] || {}).zh || st.token}」标记，不检定`)
			} else {
				start_uprising(g, { q: "uprising", r: st.region })
				return
			}
			p.i++
			continue
		}
		if (st.q === "unsettle") { start_unsettle(g, st); return }
		if (st.q === "two_regions") { setup_two_regions(g); return }
		if (st.q === "mil_available_optional") { setup_mil_recall(g, p); return }
		// E-6 爱德华·豪斯：归还哪张等候室议题由事件决定者选（打断步骤流，选完续跑）
		if (st.q === "return_waiting") { if (setup_wait_pick(g, st, p)) return }
		// 会议事件里的额外部署（E-45 下半）：打断步骤流，等决定者做完部署再续跑
		if (st.q === "deploy_bonus") {
			if (setup_pend_deploy(g, st, p)) return
			log(g, "  · 丘吉尔：没有可部署的军队，事件效果跳过")
			p.i++
			continue
		}
		apply_step(g, st, p)
		p.i++
	}
	const after = p ? p.after : null
	g.pend = null
	after_steps(g, after)
}

function after_steps(g, tag) {
	if (tag === "after_event") {
		finish_event_card(g)
		g.settle.phase = "advance"
		g.decider = soloFlowDecider(g)
		g.state = "advance_issue"
	} else if (tag === "after_crisis") {
		after_crisis(g)
	} else if (tag === "after_uprising") {
		after_uprising(g)
	} else if (tag === "after_unsettle") {
		after_unsettle(g)
	} else if (tag === "resume_each") {
		next_each(g)
	} else {
		g.state = "turn"
	}
}

function apply_step(g, st, p) {
	const decider = p.decider
	if (st.q === "unrest") {
		let rid = st.r
		// "checked"：本次起义检定的区域（起义未指定区域时取动荡最高的若干个，取第一个）
		if (rid === "checked") rid = (g.uprising && g.uprising.regions && g.uprising.regions[0]) || null
		if (rid === "random") {
			const d = roll_die(g)
			const rg = data.REGIONS.filter(function (r) { return r.die === d })[0]
			if (!rg) { log(g, `  · 随机区域骰出 ${d}：无效果`); return }
			rid = rg.id
			log(g, `  · 随机区域：${rg.zh}（骰 ${d}）`)
		}
		if (rid === "settled") rid = data.ISSUE_BY_ID[g.settle && g.settle.issue] ? data.ISSUE_BY_ID[g.settle.issue].region : null
		if (!rid || !g.regions[rid]) return
		unrest_add(g, rid, st.n)
	} else if (st.q === "keg") {
		let rid = st.r
		if (rid === "random") {
			const d = roll_die(g)
			const rg = data.REGIONS.filter(function (r) { return r.die === d })[0]
			if (!rg) { log(g, `  · 随机区域骰出 ${d}：无效果`); return }
			rid = rg.id
			log(g, `  · 随机区域：${rg.zh}（骰 ${d}）`)
		}
		if (rid === "settled") rid = data.ISSUE_BY_ID[g.settle && g.settle.issue] ? data.ISSUE_BY_ID[g.settle.issue].region : null
		if (!rid || !g.regions[rid]) return
		keg_add(g, rid, st.n)
	} else if (st.q === "happy") {
		let who = st.p
		if (who === "self") who = decider
		else if (who === "chosen") who = p.ctx.chosen
		else if (who === "each") who = p.ctx.each
		else if (who === "lowest") {
			// 最低幸福度（并列则全部）
			let min = 99
			g.roles.forEach(function (x) { min = Math.min(min, g.happy[x]) })
			g.roles.forEach(function (x) { if (g.happy[x] === min) happy_add(g, x, st.n) })
			return
		}
		if (who) happy_add(g, who, st.n)
	} else if (st.q === "infl") {
		if (st.p === "self") { infl_change(g, decider, st.n, st.mode) }
		else if (st.p === "each") { infl_change(g, p.ctx.each, st.n, st.mode) }
		else if (st.p === "lowest") {
			let min = 99
			g.roles.forEach(function (x) { min = Math.min(min, g.happy[x]) })
			g.roles.forEach(function (x) { if (g.happy[x] === min) infl_change(g, x, st.n, st.mode) })
		}
		// v1.0.6：也接受直接写国家 id（E-42「被选玩家自己付 4 影响力」）。
		// 用 g.infl 守卫，2P 的非座位国/未知键安全跳过。
		else if (g.infl[st.p]) { infl_change(g, st.p, st.n, st.mode) }
	} else if (st.q === "infl_per_token") {
		const want = tokens_on_settled(g, st.token) * st.n
		if (want > 0) {
			const got = infl_gain(g, decider, want)
			log(g, `  · 回收 ${got} 影响力${got < want ? `（耗尽区只有 ${got} 个，其余作废）` : ""}`)
		}
	} else if (st.q === "unrest_per_token") {
		const n = tokens_on_settled(g, st.token) * st.n
		if (n > 0 && g.regions[st.r]) unrest_add(g, st.r, n)
	} else if (st.q === "mil_to_exhausted") {
		// every=true（危机 E-25/E-43「所有已部署军队移入耗尽区」）：每支已部署的都转；
		// 否则（会议事件 E-13）每人只转 1 支。旧实现一律 break，危机卡只转了每人一支（v1.0.5 修）
		const many = st.every === true
		g.roles.forEach(function (x) {
			for (const rid in g.mil[x].dep) {
				if (g.mil[x].dep[rid]) {
					delete g.mil[x].dep[rid]
					g.mil[x].exh++
					log(g, `  · ${data.NATIONS[x].zh} 在 ${rid} 的军队转入耗尽区`)
					if (!many) break
				}
			}
		})
	} else if (st.q === "recover_all") {
		g.roles.forEach(function (x) { infl_gain(g, x, Math.min(st.n, g.infl[x].exh)) })
		log(g, `  · 所有玩家回收最多 ${st.n} 影响力`)
	} else if (st.q === "happy_per_deployed") {
		g.roles.forEach(function (x) {
			let cnt = 0
			for (const rid in g.mil[x].dep) if (g.mil[x].dep[rid]) cnt++
			if (cnt) happy_add(g, x, st.n * cnt)
		})
	} else if (st.q === "controller_happy") {
		const ctrl = g.settle && g.settle.controller
		if (ctrl) happy_add(g, ctrl, st.n)
	} else if (st.q === "unrest_settled") {
		const id = g.settle && g.settle.issue
		const def = id && data.ISSUE_BY_ID[id]
		if (def && g.regions[def.region]) unrest_add(g, def.region, st.n)
	} else if (st.q === "unrest_from_settled") {
		const gained = (g.settle && g.settle.gainedUnrest) || {}
		for (const rid in gained) if (gained[rid] > 0) unrest_add(g, rid, st.n)
	} else if (st.q === "most_issues_exhaust") {
		let max = -1, list = []
		g.roles.forEach(function (x) {
			const n = g.settled[x] ? g.settled[x].length : 0
			if (n > max) { max = n; list = [x] } else if (n === max) list.push(x)
		})
		list.forEach(function (x) { infl_exhaust(g, x, st.n); log(g, `  · ${data.NATIONS[x].zh} 耗尽 ${st.n} 影响力`) })
	} else if (st.q === "uprising_or_unrest") {
		// 旧存档兜底。正常路径见 crisis_steps：E-27 危机 = 起义检定（无指定区域 → 动荡最高者），
		// 若无起义则 +1 动荡。旧实现只掷了个骰子、什么都不做（v1.0.5 修）。
		start_uprising(g, { q: "uprising", r: null, ifNone: [{ q: "unrest", r: "checked", n: 1 }] })
		return
	} else if (st.q === "return_waiting") {
		// 兜底（旧存档停在中间态时）：正常情况下 run_pend 已把它升级成 wait_pick 交互，
		// 由事件决定者单选；这里沿用旧行为"影响力最多的一张"，只为不卡死存档。
		const auto = best_return_issue(g)
		if (auto) do_return_waiting(g, auto)
	} else if (st.q === "remove_keg_choose") {
		// 旧存档兜底：正常流程已在 run_pend 升级成"选区域"交互（v1.0.5）。
		if (g.infl[decider].avail >= st.cost) {
			infl_exhaust(g, decider, st.cost)
			// 兜底仍按"火药桶最多"自动挑一个
			let best = null, bestV = -1
			REGION_IDS.forEach(function (rid) { if (g.regions[rid].keg > bestV) { bestV = g.regions[rid].keg; best = rid } })
			if (bestV > 0) keg_add(g, best, -1)
			log(g, `  · 支付 ${st.cost} 影响力移除火药桶`)
		}
	} else if (st.q === "keg_paid") {
		if (g.infl[decider].avail >= st.cost) {
			infl_exhaust(g, decider, st.cost)
			keg_add(g, st.r, 1)
		}
	} else if (st.q === "unrest_paid") {
		if (g.infl[decider].avail >= st.cost) {
			infl_exhaust(g, decider, st.cost)
			unrest_add(g, st.r, st.n)
		}
	} else if (st.q === "happy_paid") {
		if (g.infl[decider].avail >= st.cost) {
			infl_exhaust(g, decider, st.cost)
			happy_add(g, decider, st.n)
		}
	} else if (st.q === "demob") {
		// 无军队可复员：跳过（有兵时已在 setup_pend_demob 进入选择状态）
	} else if (st.q === "cond_uprising") {
		// E-27 圣雄甘地（会议事件）：
		// "If no self-determination strategy tokens on Middle East Issues, Uprising Check in the Middle East."
		// 判定 = 该区域**所有议题**（含未结算的，它们本来就带不出标记）上有没有这种战略标记；
		// 一个都没有才起义。正常流程已在 run_pend 拦截，这里只作旧存档兜底。
		if (!region_has_token(g, st.region, st.token)) { start_uprising(g, { q: "uprising", r: st.region }); return }
		log(g, `  · ${region_zh(st.region)} 议题上已有「${(data.STRAT[st.token] || {}).zh || st.token}」标记，不检定`)
	}
}

function infl_change(g, p, n, mode) {
	if (!p || !g.infl[p]) return
	if (mode === "exhaust") {
		const t = infl_exhaust(g, p, Math.abs(n))
		log(g, `  · ${data.NATIONS[p].zh} 耗尽 ${t} 影响力`)
	} else {
		const t = Math.min(Math.abs(n), g.infl[p].exh)
		infl_gain(g, p, t)
		log(g, `  · ${data.NATIONS[p].zh} 回收 ${t} 影响力`)
	}
}

/* "选择一名玩家"类事件的候选：二人局可选中美国（§19.3），美国不是座位、只作为势力参与 */
function pickable_players(g) {
	return g.scenario === "2p" ? g.roles.concat(["US"]) : g.roles.slice()
}

/* ---------- 选择：选项 ---------- */
function setup_choice(g, st) {
	// p:"choose" → 先让事件解决者选一名玩家
	if (st.p === "choose" && !(g.pend && g.pend.ctx.chosen)) {
		g.pick = { prompt: "选择一名玩家", options: pickable_players(g) }
		g.state = "pick_player"
		return
	}
	const who = st.p === "self" ? g.decider : (st.p === "chosen" || st.p === "choose" ? (g.pend ? g.pend.ctx.chosen : g.decider) : g.decider)
	// 代价不足则跳过
	if (st.cost && st.cost.infl && (!who || g.infl[who].avail < st.cost.infl)) {
		log(g, "  · 影响力不足，跳过该效果")
		g.pend.i++
		run_pend(g)
		return
	}
	g.choice = {
		prompt: st.prompt || "请选择",
		decider: who,
		options: st.options,
		cost: st.cost || null,
	}
	g.decider = who
	g.state = "choice"
}

states.choice = {
	inactive: "等待选择…",
	prompt(res) {
		res.prompt(game.choice.prompt)
		game.choice.options.forEach(function (o, i) { res.action("choose", i) })
	},
	choose(i) {
		const g = game
		const opt = g.choice.options[i]
		if (!opt) return
		if (g.choice.cost && g.choice.cost.infl) infl_exhaust(g, g.choice.decider, g.choice.cost.infl)
		log(g, `  · 选择：${opt.label}`)
		const steps = opt.steps || []
		const backTo = g.choice.decider
		g.choice = null
		const parent = g.pend
		if (!parent) {
			g.decider = g.turnOwner
			g.pend = { steps: steps.slice(), i: 0, decider: backTo, after: null, ctx: {} }
			run_pend(g)
			return
		}
		g.decider = parent.decider
		parent.steps.splice(parent.i, 1)
		parent.steps.splice.apply(parent.steps, [parent.i, 0].concat(steps))
		run_pend(g)
	},
}

states.pick_player = {
	inactive: "等待选择玩家…",
	prompt(res) {
		res.prompt(game.pick.prompt)
		game.pick.options.forEach(function (p) { res.action("pick", p) })
	},
	pick(p) {
		const g = game
		if (!g.pend) { g.pick = null; g.state = "turn"; return }
		g.pend.ctx.chosen = p
		log(g, `  · 选择了 ${data.NATIONS[p].zh}`)
		g.pick = null
		g.decider = g.pend.decider
		// 不前进：重新执行当前选择步骤（此时 chosen 已就绪）
		run_pend(g)
	},
}

/* each_player：按顺序让每位玩家选择 */
function setup_each(g, st) {
	g.eachParent = g.pend
	g.eachQ = { queue: g.roles.slice(), options: st.options, done: [] }
	next_each(g)
}
function next_each(g) {
	const q = g.eachQ
	if (!q.queue.length) {
		g.eachQ = null
		const parent = g.eachParent
		g.eachParent = null
		g.pend = parent
		g.decider = parent ? parent.decider : g.turnOwner
		if (parent) { parent.i++; run_pend(g) }
		else { g.state = "turn" }
		return
	}
	q.who = q.queue.shift()
	g.decider = q.who
	g.state = "each_choice"
}
states.each_choice = {
	inactive: "等待其他玩家依次决定…",
	prompt(res) {
		res.prompt(`${data.NATIONS[game.eachQ.who].zh} 请选择`)
		game.eachQ.options.forEach(function (o, i) { res.action("choose", i) })
	},
	choose(i) {
		const g = game
		const opt = g.eachQ.options[i]
		if (!opt) return
		const who = g.eachQ.who
		log(g, `  · ${data.NATIONS[who].zh} 选择：${opt.label}`)
		const sub = { steps: (opt.steps || []).slice(), i: 0, decider: who, after: "resume_each", ctx: { each: who } }
		g.pend = sub
		run_pend(g)
	},
}

/* ---------- 两个区域（Orlando） ---------- */
function region_zh(rid) {
	const r = data.REGIONS.filter(function (x) { return x.id === rid })[0]
	return r ? r.zh : rid
}

function setup_two_regions(g) {
	g.choice = {
		prompt: "选择一名玩家",
		decider: g.decider,
		options: g.roles.map(function (p) { return { label: data.NATIONS[p].zh, steps: [], pick: p } }),
		stage: "player",
	}
	g.state = "two_regions"
}
states.two_regions = {
	inactive: "等待选择…",
	prompt(res) {
		const c = game.choice
		if (c.stage === "player") {
			res.prompt("选择一名玩家")
			c.options.forEach(function (o, i) { res.action("pick", i) })
		} else {
			const got = game.twoRegions ? game.twoRegions.regions.length : 0
			res.prompt("选择两个区域（已选 " + got + "/2，点击区域轨道高亮格；再点确认完成）")
			REGION_IDS.forEach(function (rid) { res.action("region", rid) })
			// 凑满 2 个才暴露 confirm：否则这是一个"点了必然失败"的动作
			// （平台校验会通过、服务端只回"[无效] 需要选择两个区域"，界面像卡住，v1.0.5 修）
			if (got >= 2) res.action("confirm")
		}
	},
	pick(i) {
		const g = game
		g.twoRegions = { who: g.choice.options[i].pick, regions: [] }
		g.choice.stage = "regions"
	},
	region(rid) {
		const t = game.twoRegions
		const i = t.regions.indexOf(rid)
		// 再点一次取消（选错时不必退回重来）
		if (i >= 0) {
			t.regions.splice(i, 1)
			log(game, `  · 取消选择 ${region_zh(rid)}（已选 ${t.regions.length}/2）`)
			return
		}
		if (t.regions.length >= 2) {
			log(game, "[提示] 已选满两个区域；点已选区域可取消后重选")
			return
		}
		t.regions.push(rid)
		log(game, `  · 选择区域：${region_zh(rid)}（已选 ${t.regions.length}/2）`)
	},
	confirm() {
		const g = game
		const t = g.twoRegions
		if (t.regions.length !== 2) { log(g, "[无效] 需要选择两个区域"); return }
		g.decider = t.who
		const picked = t.regions.slice()
		g.choice = {
			prompt: `${data.NATIONS[t.who].zh}：耗尽 4 影响力，或让两个区域各 +1 动荡`,
			decider: t.who,
			options: [
				// v1.0.6：目标必须写成被选玩家本人。choice 在 pend 内执行时 decider 会被还原成
				// parent.decider（= 回合主人），写 p:"self" 会让代价从**回合主人**身上扣走。
				{ label: "耗尽 4 影响力", steps: [{ q: "infl", p: t.who, n: -4, mode: "exhaust" }] },
				{ label: "两个区域各 +1 动荡", steps: picked.map(function (rid) { return { q: "unrest", r: rid, n: 1 } }) },
			],
		}
		g.twoRegions = null   // 选区结束，棋盘恢复常态（否则"已选"标记会一直亮着）
		g.state = "choice"
	},
}

/* 残留：two_regions 的确认流程与 choice 合并，见 states.choice */

/* ============================================================================
 *  起义检定
 * ========================================================================== */
function start_uprising(g, st) {
	let regions = []
	if (st.r === "settled") {
		const def = g.settle ? data.ISSUE_BY_ID[g.settle.issue] : null
		regions = def && g.regions[def.region] ? [def.region] : []
	} else if (st.r) {
		regions = [st.r]
	} else {
		// 起义最高（并列则都检定）
		let max = -1
		REGION_IDS.forEach(function (rid) { max = Math.max(max, g.regions[rid].unrest) })
		regions = REGION_IDS.filter(function (rid) { return g.regions[rid].unrest === max })
	}
	g.uprising = {
		regions: regions,
		results: {},
		mods: {},
		queue: regions.slice(),
		baseMod: st.mod || 0,
		modToken: st.modToken || null,
		// v1.0.6：卡面是 "Add **or Subtract** 1 to the die roll for each token"——
		// 旧实现固定 +N。方向改由事件决定者选（states.uprising_token），
		// tokenN 进检定前算一次就好（检定期间不会新增已结算议题）。
		tokenN: st.modToken ? tokens_on_settled(g, st.modToken) : 0,
		tokenSign: 0,
		// v1.0.5：卡面"若无起义则…"（E-5/E-7/E-19/E-20 与 E-27 危机）。
		// 旧实现从未读取 ifNone —— data 里写了、规则引擎当没看见，整条从句被吞掉。
		ifNone: st.ifNone || null,
	}
	log(g, `** 起义检定：${regions.map(function (r) { return data.REGIONS.filter(function (x) { return x.id === r })[0].zh }).join("、")} **`)
	// 有该标记才问方向；没有标记 = 0 修正，直接进检定
	if (g.uprising.tokenN > 0) {
		g.state = "uprising_token"
		g.decider = (g.pend && g.pend.decider) || g.turnOwner
		return
	}
	next_uprising_region(g)
}

/* 标记骰点修正方向（E-3：每个博尔什维克标记 +1 或 −1，由事件决定者选一次，作用于整场检定） */
states.uprising_token = {
	inactive: "等待选择标记骰点方向…",
	prompt(res) {
		const g = game
		const u = g.uprising
		const t = (data.STRAT[u.modToken] && data.STRAT[u.modToken].zh) || u.modToken
		res.prompt(`「${t}」标记共 ${u.tokenN} 个（卡面 "Add or Subtract 1"）：每个让骰点 +1 还是 −1？`)
		res.action("token_sign", 1)
		res.action("token_sign", -1)
	},
	token_sign(v) {
		const g = game
		const u = g.uprising
		if (!u) return log(g, "[无效] 没有进行中的起义检定")
		u.tokenSign = Number(v) > 0 ? 1 : -1
		log(g, `  · 标记修正：${u.tokenN} 个「${u.modToken}」标记，骰点 ${u.tokenSign > 0 ? "+" : "−"}${u.tokenN}`)
		next_uprising_region(g)
	},
}

function next_uprising_region(g) {
	const u = g.uprising
	if (!u.queue.length) { start_resolve_phase(g); return }
	u.current = u.queue.shift()
	// v1.0.6：骰点修正是**按区域**宣布的，换区必须清空——旧版只在 start_uprising 初始化一次，
	// 第二个区域的骰点会继承前一个区域的 mods（两区并列/动荡最高取多区时必现）。
	// baseMod / modToken 是卡面给的全局修正，跨区保留。
	u.mods = {}
	u.modQueue = g.roles.filter(function (p) {
		const col = g.mil[p].dep[u.current]
		return col && col >= 5 && col <= 7
	})
	// §13.2a：多名玩家可修正时按顺序宣布，**主动玩家最后宣布**（信息优势归主动玩家）
	const ownerIdx = u.modQueue.indexOf(g.turnOwner)
	if (ownerIdx >= 0) { u.modQueue.splice(ownerIdx, 1); u.modQueue.push(g.turnOwner) }
	g.state = "uprising_mod"
	g.decider = u.modQueue.length ? u.modQueue[0] : g.turnOwner
	if (!u.modQueue.length) roll_uprising(g)
}

states.uprising_mod = {
	inactive: "等待修正骰点…",
	prompt(res) {
		const g = game
		res.prompt(`${data.NATIONS[g.decider].zh}：${data.REGIONS.filter(function (x) { return x.id === g.uprising.current })[0].zh} 起义检定，是否修正骰点？`)
		res.action("mod", -1)
		res.action("mod", 0)
		res.action("mod", 1)
	},
	mod(v) {
		const g = game
		const u = g.uprising
		u.mods[g.decider] = (u.mods[g.decider] || 0) + Number(v)
		log(g, `  · ${data.NATIONS[g.decider].zh} 宣布骰点修正 ${v > 0 ? "+" : ""}${v}`)
		u.modQueue.shift()
		if (u.modQueue.length) { g.decider = u.modQueue[0]; return }
		roll_uprising(g)
	},
}

function start_resolve_phase(g) {
	const u = g.uprising
	u.resolveList = u.regions.filter(function (rid) { return u.results[rid] && u.results[rid].uprising })
	u.resolveIdx = 0
	g.decider = g.turnOwner
	next_resolve(g)
}

function next_resolve(g) {
	const u = g.uprising
	if (!u) { finish_all_uprisings(g); return }
	if (!u.resolveList) { finish_all_uprisings(g); return }
	if (u.resolveIdx >= u.resolveList.length) { finish_all_uprisings(g); return }
	u.current = u.resolveList[u.resolveIdx]
	g.decider = g.turnOwner
	begin_uprising_region(g)
}

function finish_all_uprisings(g) {
	const u = g.uprising
	g.state = "turn"
	g.decider = g.turnOwner
	// v1.0.5：补执行 ifNone（"若无起义则…"）。判据 = 本次所有检定区域都没爆发起义。
	// 挂在步骤流上时插到当前步骤之后，由 run_pend 接着跑（与两段式交互的恢复口径一致）。
	if (u && u.ifNone && u.ifNone.length) {
		const anyUp = (u.regions || []).some(function (r) { return u.results[r] && u.results[r].uprising })
		if (!anyUp) {
			log(g, "  · 无起义：执行「若无起义」的附加效果")
			if (g.pend) {
				g.pend.steps.splice.apply(g.pend.steps, [g.pend.i + 1, 0].concat(u.ifNone.slice()))
			} else {
				u.ifNone.forEach(function (s) { apply_step(g, s, { decider: u.decider || g.turnOwner, ctx: {} }) })
			}
		}
		u.ifNone = null
	}
	if (g.pend) { g.pend.i++; run_pend(g) }
	else { after_uprising(g) }
}

function roll_uprising(g) {
	const u = g.uprising
	const rid = u.current
	const level = g.regions[rid].unrest
	const th = data.TRACK.threshold[level - 1]
	g.decider = g.turnOwner
	if (th === null) {
		log(g, `  · ${data.REGIONS.filter(function (x) { return x.id === rid })[0].zh} 动荡 ${level} 列：不会起义`)
		u.results[rid] = { level: level, roll: 0, mod: 0, uprising: false }
		next_uprising_region(g)
		return
	}
	let mod = u.baseMod || 0
	for (const p in u.mods) mod += u.mods[p]
	if (u.modToken) {
		// v1.0.6：方向由决定者选（states.uprising_token）。旧存档没有 tokenN → 沿用原来的固定 +N。
		if (u.tokenN === undefined) mod += tokens_on_settled(g, u.modToken)
		else mod += (u.tokenSign || 0) * u.tokenN
	}
	const roll = roll_die(g)
	const total = roll + mod
	const up = total >= th
	u.results[rid] = { level: level, roll: roll, mod: mod, total: total, need: th, uprising: up }
	log(g, `  · ${data.REGIONS.filter(function (x) { return x.id === rid })[0].zh}：骰 ${roll}${mod ? (mod > 0 ? "+" : "") + mod : ""} = ${total} vs 阈值 ${th} → ${up ? "**起义爆发**" : "无起义"}`)
	next_uprising_region(g)
}

/* ---------- 起义：确定受影响玩家与议题 ---------- */
function begin_uprising_region(g) {
	const u = g.uprising
	const rid = u.current
	const res = u.results[rid]
	if (!res || !res.uprising) { next_uprising_region(g); return }
	u.region = rid
	// 3a. 受影响玩家：该区域议题最多者
	let max = 0
	g.roles.forEach(function (p) { max = Math.max(max, issues_in_region(g, p, rid)) })
	let tied = g.roles.filter(function (p) { return issues_in_region(g, p, rid) === max })
	if (max === 0) {
		// 二人局：美国可控制议题，但它不参与起义竞价 → 房规按"无玩家控制议题"处理，避免卡在无人可选的死局
		const usCnt = issues_in_region(g, "US", rid)
		const extra = usCnt ? `（美国控制 ${usCnt} 个议题，中立势力不参与起义）` : ""
		log(g, `  · ${data.REGIONS.filter(function (x) { return x.id === rid })[0].zh}：无人控制议题${extra}，起义结束（火药桶仍推进）`)
		u.region = rid
		u.issue = null
		u.winner = null
		reset_unrest(g, rid)
		check_strategy_pick(g)
		finish_region_uprising(g)
		return
	}
	if (tied.length === 1) {
		u.affected = tied[0]
		log(g, `  · 受影响玩家：${data.NATIONS[u.affected].zh}（该区域 ${max} 个议题）`)
		pick_uprising_issue(g)
		return
	}
	// 并列：该区域军队最靠左者决定；无军队则掷骰
	let chooser = null, bestCol = 99
	REGION_IDS.forEach(function () { })
	g.roles.forEach(function (p) {
		const c = g.mil[p].dep[rid]
		if (c && c < bestCol) { bestCol = c; chooser = p }
	})
	if (chooser) {
		u.chooser = chooser
		u.tied = tied
		g.decider = chooser
		g.state = "uprising_choose_player"
		log(g, `  · 并列：由 ${data.NATIONS[chooser].zh}（军队在第 ${bestCol} 列）决定受影响玩家`)
		return
	}
	// 掷骰：§13.3a「并列者各掷 1 颗骰，点数最高者成为对象，平手重掷直到选出唯一一人」
	let pool = tied.slice()
	let best = null
	while (pool.length > 1) {
		let high = -1
		let winners = []
		pool.forEach(function (p) {
			const d = roll_die(g)
			log(g, `  · ${data.NATIONS[p].zh} 掷骰 ${d}`)
			if (d > high) { high = d; winners = [p] }
			else if (d === high) winners.push(p)
		})
		if (winners.length === 1) { best = winners[0]; break }
		log(g, `  · 并列最高 ${high} 点：${winners.map(function (p) { return data.NATIONS[p].zh }).join("、")} 重掷`)
		pool = winners
	}
	if (!best) best = pool[0]
	u.affected = best
	log(g, `  · 受影响玩家：${data.NATIONS[best].zh}`)
	pick_uprising_issue(g)
}

states.uprising_choose_player = {
	inactive: "等待选择受影响玩家…",
	prompt(res) {
		res.prompt("选择受起义影响的玩家")
		game.uprising.tied.forEach(function (p) { res.action("pick", p) })
	},
	pick(p) {
		const g = game
		g.uprising.affected = p
		// 1.1.1：chooser 只在"等他选"的窗口里有效，选完即删——否则棋盘上的金环会一直留着
		delete g.uprising.chooser
		g.decider = g.turnOwner
		log(g, `  · 受影响玩家：${data.NATIONS[p].zh}`)
		pick_uprising_issue(g)
	},
}

function pick_uprising_issue(g) {
	const u = g.uprising
	const rid = u.region
	const list = (g.settled[u.affected] || []).filter(function (id) {
		const def = data.ISSUE_BY_ID[id]
		return def && def.region === rid
	})
	if (!list.length) {
		log(g, "  · 没有可被颠覆的议题")
		reset_unrest(g, rid)
		check_strategy_pick(g)
		finish_region_uprising(g)
		return
	}
	let maxVp = 0
	list.forEach(function (id) { maxVp = Math.max(maxVp, data.ISSUE_BY_ID[id].vp) })
	const top = list.filter(function (id) { return data.ISSUE_BY_ID[id].vp === maxVp })
	if (top.length === 1) {
		start_bid(g, top[0])
	} else {
		u.issueChoices = top
		g.decider = u.affected
		g.state = "uprising_choose_issue"
	}
}

states.uprising_choose_issue = {
	inactive: "等待选择被颠覆的议题…",
	prompt(res) {
		res.prompt("选择被起义颠覆的议题（VP 并列）")
		game.uprising.issueChoices.forEach(function (id) { res.action("pick", id) })
	},
	pick(id) {
		const g = game
		g.decider = g.turnOwner
		start_bid(g, id)
	},
}

/* ---------- 事件：颠覆议题 ---------- */
function start_unsettle(g, st) {
	const list = all_settled_issues(g).filter(function (id) {
		const def = data.ISSUE_BY_ID[id]
		if (st.kind === "any") return def.region === "League" || def.region === "Reparations"
		return def.region === st.kind
	})
	if (!list.length) {
		log(g, `  · 没有可颠覆的 ${st.kind === "any" ? "国联/赔款" : st.kind} 议题，效果跳过`)
		g.pend.i++
		run_pend(g)
		return
	}
	g.unsettle = { kind: st.kind, list: list, decider: g.decider }
	// §20.6.2：颠覆哪张议题由玩家全权决定（含放弃）
	if (g.solo20) g.decider = g.solo20.me
	g.state = "unsettle_pick"
}
states.unsettle_pick = {
	inactive: "等待选择被颠覆的议题…",
	prompt(res) {
		res.prompt("选择要被颠覆的议题")
		game.unsettle.list.forEach(function (id) { res.action("pick", id) })
		res.action("skip")
	},
	pick(id) {
		const g = game
		const it = g.issues[id]
		const def = data.ISSUE_BY_ID[id]
		if (it.ctrl && g.settled[it.ctrl]) {
			const i = g.settled[it.ctrl].indexOf(id)
			if (i >= 0) g.settled[it.ctrl].splice(i, 1)
		}
		log(g, `  · ${def.zh} 被颠覆（原控制方 ${it.ctrl ? data.NATIONS[it.ctrl].zh : "无"}）`)
		it.ctrl = null
		it.settled = false
		it.strat = []
		g.unsettle = null
		g.uprising = { issue: id, region: def.region, results: {}, queue: [], noReset: true, noStrategy: true }
		start_bid(g, id)
	},
	skip() {
		const g = game
		g.unsettle = null
		g.pend.i++
		run_pend(g)
	},
}
function after_unsettle(g) {
	g.uprising = null
	g.state = "turn"
}

/* ---------- 竞价 ---------- */
/* 竞价兵力：可用军队各算 1，起义地区内那支算 2（规则书 Uprising 4.Bid 前的 Important Note）。
 * 区域内那支只能整体参战，不能拆成 1 —— 所以合法出价不是 0..max 的连续区间，
 * 必须单独校验（曾经 max=avail+2 允许出 1，支付时扣不到可用军队，等于白赢竞价）。 */
function bid_capacity(g, p, rid) {
	const noMil = g.issues[g.uprising.issue] && data.ISSUE_BY_ID[g.uprising.issue].noMilitary
	if (noMil) return { avail: 0, dep: 0, max: 0 }
	const dep = g.mil[p].dep[rid] ? 2 : 0
	return { avail: g.mil[p].avail, dep: dep, max: g.mil[p].avail + dep }
}
function bid_legal(g, p, rid, m) {
	const c = bid_capacity(g, p, rid)
	if (m < 0 || m > c.max) return false
	if (m <= c.avail) return true                          // 全部用可用军队
	if (c.dep && m >= 2 && m - 2 <= c.avail) return true   // 区域内那支(2) + 若干可用
	return false
}
function max_bid_mil(g, p, rid) { return bid_capacity(g, p, rid).max }

function start_bid(g, issueId, skipChange) {
	const u = g.uprising
	u.issue = issueId
	// §20.9 换方：议题被颠覆（起义或事件）→ 玩家立即改控势力值最低一方，
	// 且在竞价之前完成——"玩家将控制新势力参与该议题的竞价"
	if (g.solo20 && !skipChange) {
		const asked = solo_change_faction(g)
		if (asked) {
			g.soloAsk.resume = { kind: "start_bid", issueId: issueId }
			return
		}
	}
	// 从原控制者开始顺时针
	const ctrl = g.issues[issueId].ctrl
	const start = ctrl && g.roles.indexOf(ctrl) >= 0 ? g.roles.indexOf(ctrl) : 0
	const order = []
	for (let i = 0; i < g.roles.length; i++) order.push(g.roles[(start + i) % g.roles.length])
	u.bid = { order: order, idx: 0, best: null, passed: {}, log: [] }
	if (g.solo20) {
		// §20.8：先确定两个 bot 的出价，再由玩家决定是否压过最高价
		const bids = g.bots.map(function (b) { return soloBotBid(g, b) }).filter(Boolean)
		let tiedBots = null
		if (bids.length === 2 && bids[0].mil === bids[1].mil && bids[0].inf === bids[1].inf) {
			// 并列：影响力较多者再多出 1 个影响力；影响力也相同则都只出 PIV（并列，玩家弃权时选赢家）
			const a = bids[0], b = bids[1]
			const richer = g.infl[a.by].avail > g.infl[b.by].avail ? a : (g.infl[b.by].avail > g.infl[a.by].avail ? b : null)
			if (richer && richer.inf < g.infl[richer.by].avail) richer.inf++
			else tiedBots = [a.by, b.by]
		}
		bids.forEach(function (x) {
			log(g, `  · [bot] ${data.NATIONS[x.by].zh} 出价：军队 ${x.mil} + 影响力 ${x.inf}（§20.8）`)
		})
		if (bids.length) {
			let best = bids[0]
			bids.forEach(function (x) {
				if (x.mil > best.mil || (x.mil === best.mil && x.inf > best.inf)) best = x
			})
			u.bid.best = tiedBots ? { by: null, mil: best.mil, inf: best.inf } : { by: best.by, mil: best.mil, inf: best.inf }
			u.bid.soloTied = tiedBots
			if (tiedBots) log(g, `  · 两个 bot 出价相同（军队 ${best.mil} + 影响力 ${best.inf}）：你不压价则由你选赢家`)
		} else {
			log(g, "  · 两个 bot 都出不起价")
		}
		log(g, `** 竞价：${data.ISSUE_BY_ID[issueId].zh}（是否压过最高价由你决定，§20.8）**`)
		g.decider = g.solo20.me
		g.state = "bid"
		return
	}
	log(g, `** 竞价：${data.ISSUE_BY_ID[issueId].zh}（从 ${data.NATIONS[order[0]].zh} 开始）**`)
	g.decider = order[0]
	g.state = "bid"
}

states.bid = {
	inactive: "等待竞价…",
	prompt(res) {
		const g = game
		const u = g.uprising
		const b = u.bid
		const p = g.solo20 ? g.solo20.me : b.order[b.idx]
		const maxM = max_bid_mil(g, p, u.region)
		const maxI = g.infl[p].avail
		let txt = `${data.NATIONS[p].zh} 竞价 ${data.ISSUE_BY_ID[u.issue].zh}（军队上限 ${maxM}，影响力 ${maxI}）`
		if (b.best) txt += b.best.by
			? `；当前最高：${data.NATIONS[b.best.by].zh} 军队 ${b.best.mil} + 影响力 ${b.best.inf}`
			: `；两个 bot 并列出价：军队 ${b.best.mil} + 影响力 ${b.best.inf}（你不压价则由你选赢家，§20.8）`
		res.prompt(txt)
		for (let m = 0; m <= maxM; m++) {
			if (!bid_legal(g, p, u.region, m)) continue
			for (let i = 0; i <= Math.min(maxI, 12); i++) {
				if (m === 0 && i === 0) continue
				if (b.best) {
					if (m < b.best.mil) continue
					if (m === b.best.mil && i <= b.best.inf) continue
				}
				res.action("bid", m + "|" + i)
			}
		}
		res.action("pass")
	},
	bid(arg) {
		const g = game
		const u = g.uprising
		const b = u.bid
		// v1.0.5：官方单人局只有玩家出价，必须按"玩家执掌方"记账。
		// 旧代码取 b.order[b.idx]（solo 分支从不 advance_bid，idx 恒 0 = 原控制者起始位），
		// 于是玩家的出价由 bot 付账、议题也判给 bot（prompt 用 solo20.me，两边口径不一致）。
		const p = g.solo20 ? g.solo20.me : b.order[b.idx]
		const parts = String(arg).split("|")
		const mil = Number(parts[0]), inf = Number(parts[1])
		if (!bid_legal(g, p, u.region, mil)) { log(g, "[无效] 军队不足（区域内那支算 2，不能拆开出价）"); return }
		if (inf > g.infl[p].avail) { log(g, "[无效] 影响力不足"); return }
		if (b.best) {
			if (mil < b.best.mil || (mil === b.best.mil && inf <= b.best.inf)) { log(g, "[无效] 必须压过当前最高竞价"); return }
		}
		b.best = { by: p, mil: mil, inf: inf }
		log(g, `  · ${data.NATIONS[p].zh} 竞价：军队 ${mil} + 影响力 ${inf}`)
		if (g.solo20) { resolve_bid(g); return }   // §20.8：玩家压价后立即结算
		advance_bid(g)
	},
	pass() {
		const g = game
		const b = g.uprising.bid
		const who = g.solo20 ? g.solo20.me : b.order[b.idx]
		b.passed[who] = true
		log(g, `  · ${data.NATIONS[who].zh} 放弃竞价`)
		if (g.solo20) {
			// §20.8：玩家弃权 → 最高价的 bot 获得（两 bot 并列时由玩家选赢家）
			const t = b.soloTied
			if (t && t.length === 2) {
				g.soloAsk = {
					kind: "bid_winner",
					prompt: `你不压价：两个 bot 出价相同（军队 ${b.best.mil} + 影响力 ${b.best.inf}），选择获得议题的一方`,
					options: t.map(function (p) { return { label: data.NATIONS[p].zh, value: p } }),
					ctx: { mil: b.best.mil, inf: b.best.inf },
				}
				g.decider = g.solo20.me
				g.state = "solo_pick"
				return
			}
			resolve_bid(g)
			return
		}
		advance_bid(g)
	},
}

function advance_bid(g) {
	const b = g.uprising.bid
	let guard = 0
	do {
		b.idx++
		if (b.idx >= b.order.length) {
			// 一轮结束：若只剩一个未放弃且有竞价，则结束
			const active = b.order.filter(function (p) { return !b.passed[p] })
			if (!b.best || active.length <= 1) { resolve_bid(g); return }
			b.idx = 0
			while (b.idx < b.order.length && b.passed[b.order[b.idx]]) b.idx++
			if (b.idx >= b.order.length) { resolve_bid(g); return }
			g.decider = b.order[b.idx]
			return
		}
		if (b.passed[b.order[b.idx]]) continue
		g.decider = b.order[b.idx]
		return
	} while (guard++ < 20)
	resolve_bid(g)
}

function resolve_bid(g) {
	const u = g.uprising
	const b = u.bid
	const issueId = u.issue
	const it = g.issues[issueId]
	if (!b.best) {
		log(g, "  · 无人竞价，议题进入弃牌堆")
		// 从原控制者区域移除
		if (it.ctrl && g.settled[it.ctrl]) {
			const i = g.settled[it.ctrl].indexOf(issueId)
			if (i >= 0) g.settled[it.ctrl].splice(i, 1)
		}
		it.ctrl = null
		it.settled = false
		it.strat = []
		g.discard.unshift(issueId)
		u.winner = null
		reset_unrest(g, u.region)
		check_strategy_pick(g)
		finish_region_uprising(g)
		return
	}
	const w = b.best.by
	// 支付军队：优先使用区域内军队（算 2），其余用可用军队
	let need = b.best.mil
	let spent = 0
	const rid = u.region
	if (g.mil[w].dep[rid] && need >= 2) {
		delete g.mil[w].dep[rid]
		g.mil[w].exh++
		need -= 2
		spent++
	}
	while (need > 0 && g.mil[w].avail > 0) {
		g.mil[w].avail--
		g.mil[w].exh++
		need--
		spent++
	}
	infl_exhaust(g, w, b.best.inf)
	log(g, `  · ${data.NATIONS[w].zh} 赢得竞价：支付 ${spent} 支军队、${b.best.inf} 影响力${spent ? `，幸福度 -${spent}` : ""}`)
	if (spent) happy_add(g, w, -spent)
	// 转移控制
	if (it.ctrl && g.settled[it.ctrl]) {
		const i = g.settled[it.ctrl].indexOf(issueId)
		if (i >= 0) g.settled[it.ctrl].splice(i, 1)
	}
	it.ctrl = w
	it.settled = true
	it.strat = [] // 旧战略标记丢弃
	if (!g.settled[w]) g.settled[w] = []
	g.settled[w].push(issueId)
	u.winner = w
	log(g, `  · ${data.ISSUE_BY_ID[issueId].zh} 转由 ${data.NATIONS[w].zh} 控制`)
	if (!u.noReset) reset_unrest(g, rid)
	g.decider = w
	g.state = "uprising_option"
}

function reset_unrest(g, rid) {
	if (!g.regions[rid]) return
	keg_add(g, rid, 1)
	const r = g.regions[rid]
	let target = Math.min(8, r.keg + 1)
	if (target <= r.keg) target = r.keg + 1
	r.unrest = target
	log(g, `  · ${data.REGIONS.filter(function (x) { return x.id === rid })[0].zh} 动荡重置为 ${r.unrest}（火药桶 ${r.keg}）`)
}

states.uprising_option = {
	inactive: "等待选择议题选项…",
	prompt(res) {
		const g = game
		const id = g.uprising.issue
		res.prompt(`${data.NATIONS[g.decider].zh} 重新控制 ${data.ISSUE_BY_ID[id].zh}：选择选项（旧战略标记已丢弃）`)
		data.ISSUE_BY_ID[id].options.forEach(function (o, i) { res.action("pick", i) })
	},
	pick(i) {
		const g = game
		const id = g.uprising.issue
		const opt = data.ISSUE_BY_ID[id].options[i]
		if (!opt) return
		g.issues[id].opt = i
		log(g, `  · 选择【${opt.label}】`)
		g.settle = g.settle || { gainedUnrest: {} }
		g.settle.gainedUnrest = {}
		g.settle.issue = id
		if (hasAnyOwnerEff(opt.eff)) {
			start_naval_ask(g, id, Number(i), "uprising")
			return
		}
		apply_issue_effects(g, id, opt.eff)
		check_strategy_pick(g)
		finish_region_uprising(g)
	},
}

function finish_region_uprising(g) {
	// 若战略卡仍在选择中，等选择完成后再继续
	if (g.strategyQueue && !g.flags.strategyDone) return
	const u = g.uprising
	if (!u) return
	u.current = null
	u.resolveIdx++
	next_resolve(g)
}

function after_uprising(g) {
	g.uprising = null
	if (g.settle) { g.settle.phase = "draw_event"; g.state = "draw_event"; g.decider = soloFlowDecider(g) }
	else { g.state = "turn"; g.decider = null }
}

/* ---------- 战略卡选择（首次起义后） ---------- */
function check_strategy_pick(g) {
	if (g.solo20) { g.flags.strategyDone = true; return }   // §20.2：官方单人局不用战略卡
	if (g.flags.strategyDone) return
	if (!g.uprising || !g.uprising.region || g.uprising.noStrategy) return
	// §15.1：星数从低到高选；§15.1.3 并列时「距当前主动玩家顺时针最近」者先选
	const n = g.roles.length
	const ti = Math.max(0, g.roles.indexOf(g.turnOwner))
	const ringDist = function (p) { return (g.roles.indexOf(p) - ti + n) % n }
	g.strategyQueue = g.roles.slice().sort(function (a, b) {
		const d = total_issue_vp(g, a) - total_issue_vp(g, b)
		if (d !== 0) return d
		return ringDist(a) - ringDist(b)
	})
	g.strategyIdx = 0
	log(g, "** 首次起义结束：按议题星数从低到高选择战略卡 **")
	next_strategy_pick(g)
}
function total_issue_vp(g, p) {
	let n = 0
	;(g.settled[p] || []).forEach(function (id) { n += data.ISSUE_BY_ID[id].vp })
	return n
}
function next_strategy_pick(g) {
	if (!g.strategyQueue || g.strategyIdx >= g.strategyQueue.length || !g.strategies.pool.length) {
		g.flags.strategyDone = true
		g.strategyQueue = null
		log(g, "** 战略卡选择完成 **")
		return
	}
	g.decider = g.strategyQueue[g.strategyIdx]
	g.state = "strategy_pick"
}
states.strategy_pick = {
	inactive: "等待选择战略卡…",
	prompt(res) {
		const g = game
		res.prompt(`${data.NATIONS[g.decider].zh}（议题 ${total_issue_vp(g, g.decider)} 星）选择战略卡`)
		g.strategies.pool.forEach(function (id) { res.action("pick", id) })
	},
	pick(id) {
		const g = game
		const i = g.strategies.pool.indexOf(id)
		if (i < 0) return
		g.strategies.pool.splice(i, 1)
		g.strategies.pick[g.decider] = id
		log(g, `  · ${data.NATIONS[g.decider].zh} 选择战略卡：${data.STRAT_BY_ID[id].zh}`)
		g.strategyIdx++
		next_strategy_pick(g)
		if (g.flags.strategyDone) finish_region_uprising(g)
	},
}

/* ============================================================================
 *  终局与计分
 * ========================================================================== */
function signed(g, who) { return g.happy[who] >= 15 }

function score_player(g, p) {
	const detail = []
	let total = 0
	// 1. 控制议题
	let issueVp = 0
	;(g.settled[p] || []).forEach(function (id) {
		const def = data.ISSUE_BY_ID[id]
		issueVp += id === data.GAME_END_ID ? 7 : def.vp
	})
	detail.push({ label: "控制议题", vp: issueVp })
	total += issueVp
	// 2. 旗标战略标记（仅自己控制的议题上的本国旗标）
	let flagVp = 0
	;(g.settled[p] || []).forEach(function (id) {
		g.issues[id].strat.forEach(function (s) {
			if ((s.t === "NV" || s.t === "EM") && s.n === p) flagVp++
		})
	})
	detail.push({ label: "旗标标记", vp: flagVp })
	total += flagVp
	// 3. 战略卡
	let cardVp = 0
	const sid = g.strategies.pick[p]
	if (sid) {
		const card = data.STRAT_BY_ID[sid]
		card.conds.forEach(function (c) {
			cardVp += cond_vp(g, p, c)
		})
	}
	detail.push({ label: "战略卡", vp: cardVp })
	total += cardVp
	// 4. 幸福度排名
	const happyVp = happy_score(g, p)
	detail.push({ label: "幸福度", vp: happyVp })
	total += happyVp
	return { total: total, detail: detail }
}

/* 幸福度得分（含并列同名次、归零 −5）——score_player 与战略卡 happy_x2 共用同一口径。
 * 规则书 §18.3：幸福度 ×2 = 最终只算一次翻倍，所以 happy_x2 条件按"再加一份本得分"实现。 */
function happy_score(g, p) {
	let happyVp = 0
	const ranked = g.roles.slice().sort(function (a, b) { return g.happy[b] - g.happy[a] })
	const scale = g.roles.length === 4 ? [6, 4, 2, 0] : (g.roles.length === 3 ? [6, 3, 0] : [6, 0])
	let prevHappy = null, prevPts = null
	ranked.forEach(function (x, i) {
		let pts
		if (prevHappy !== null && g.happy[x] === prevHappy) pts = prevPts
		else { pts = scale[i] !== undefined ? scale[i] : 0; prevHappy = g.happy[x]; prevPts = pts }
		if (x === p) happyVp = pts
	})
	if (g.happy[p] === 0) happyVp -= 5
	return happyVp
}

function cond_vp(g, p, c) {
	let n = 0
	const settled = all_settled_issues(g)
	if (c.k === "per_token") {
		settled.forEach(function (id) {
			g.issues[id].strat.forEach(function (s) { if (s.t === c.token) n += c.n })
		})
	} else if (c.k === "per_token_flag") {
		settled.forEach(function (id) {
			g.issues[id].strat.forEach(function (s) {
				if (s.t === c.token && (!c.flag || s.n === c.flag)) n += c.n
			})
		})
	} else if (c.k === "per_issue_region") {
		;(g.settled[p] || []).forEach(function (id) {
			if (data.ISSUE_BY_ID[id].region === c.region) n += c.n
		})
	} else if (c.k === "sign") {
		c.who.forEach(function (w) {
			const yes = signed(g, w)
			if (c.negate ? !yes : yes) n += c.n
		})
	} else if (c.k === "unrest_ge") {
		REGION_IDS.forEach(function (rid) { if (g.regions[rid].unrest >= c.n) n += c.vp })
	} else if (c.k === "unrest_le") {
		REGION_IDS.forEach(function (rid) { if (g.regions[rid].unrest <= c.n) n += c.vp })
	} else if (c.k === "per_military") {
		n += mil_total(g, p) * c.n
	} else if (c.k === "regions_held") {
		const set = {}
		// v1.0.6：只数 data.REGIONS 的 5 个地区——League / Reparations / None 是议题归属类别，
		// 不是地区（board.js 的 RORD 也把它们单列）。旧版把它们算进去，S-10 星级档位提前跳档。
		;(g.settled[p] || []).forEach(function (id) {
			const rg = data.ISSUE_BY_ID[id].region
			if (data.SPECIAL_REGIONS.indexOf(rg) < 0) set[rg] = 1
		})
		const cnt = Object.keys(set).length
		n += c.table[Math.min(cnt, c.table.length - 1)] || 0
	} else if (c.k === "happy_x2") {
		// §18.3「幸福度 ×2」：幸福度得分整体翻倍 = 再加一份（不是 ×3）
		n += happy_score(g, p)
	}
	return n
}

/* 终局原因文案（v111：加"协议结束"——房规，用户拍板按当前 VP 封盘） */
function finishWhy(why) {
	if (why === "rush") return "冲刺终点被结算"
	if (why === "solo20") return "达到目标分"
	if (why === "pact") return "多数同意结束（按当前 VP 封盘）"
	return "牌库耗尽"
}

function finish_game(g, why) {
	g.state = "game_over"
	g.active = "None"
	g.decider = null
	// §20.10 官方单人局：胜负只看玩家 VP 是否达标；计分板改列三方势力值
	if (g.solo20) {
		const s20 = g.solo20
		const strengths = solo_strengths(g)
		const win = s20.vp >= s20.target
		g.scored = ["UK", "FR", "US"].map(function (p) {
			return { p: p, total: strengths[p], detail: solo_strength_detail(g, p) }
		}).sort(function (a, b) { return b.total - a.total })
		s20.final = { win: win, vp: s20.vp, target: s20.target, strengths: strengths }
		g.result = win ? s20.me : "None"
		g.victory = win
			? `胜利！玩家 VP ${s20.vp} ≥ 目标 ${s20.target}（§20.10）`
			: `游戏结束：玩家 VP ${s20.vp} / 目标 ${s20.target}，未达标（§20.10）`
		log(g, "")
		log(g, `===== 终局（${finishWhy(why)}） =====`)
		log(g, `玩家 VP：${s20.vp} / 目标 ${s20.target} → ${win ? "** 胜利 **" : "未达标"}`)
		g.scored.forEach(function (r) {
			log(g, `${data.NATIONS[r.p].zh} 势力值 ${r.total}（${r.detail.map(function (d) { return d.label + " " + d.vp }).join("，")}）`)
		})
		log(g, `>>> ${g.victory}`)
		return
	}
	const rows = g.roles.map(function (p) { return { p: p, s: score_player(g, p) } })
	rows.sort(function (a, b) { return b.s.total - a.s.total })
	// §18.5 平局判定：①幸福度最高者胜 ②仍平则控制议题最多者胜 ③仍平则共享胜利
	let top = rows.filter(function (r) { return r.s.total === rows[0].s.total })
	if (top.length > 1) {
		let bestHappy = -1
		top.forEach(function (r) { bestHappy = Math.max(bestHappy, g.happy[r.p]) })
		top = top.filter(function (r) { return g.happy[r.p] === bestHappy })
	}
	if (top.length > 1) {
		const cnt = function (p) { return (g.settled[p] || []).length }
		let bestCnt = -1
		top.forEach(function (r) { bestCnt = Math.max(bestCnt, cnt(r.p)) })
		top = top.filter(function (r) { return cnt(r.p) === bestCnt })
	}
	g.scored = rows.map(function (r) { return { p: r.p, total: r.s.total, detail: r.s.detail } })
	g.winners = top.map(function (r) { return r.p })
	// 平台契约：result 保持单值（多赢家取排序第一个），共享胜利写进文案 + winners
	g.result = top[0].p
	g.victory = top.length > 1
		? `共享胜利：${top.map(function (r) { return data.NATIONS[r.p].zh }).join("、")}（各 ${top[0].s.total} 分）`
		: `${data.NATIONS[top[0].p].zh} 获胜（${top[0].s.total} 分）`
	log(g, "")
	log(g, `===== 终局（${finishWhy(why)}） =====`)
	rows.forEach(function (r) {
		log(g, `${data.NATIONS[r.p].zh}：${r.s.total} 分（${r.s.detail.map(function (d) { return d.label + " " + d.vp }).join("，")}）`)
	})
	log(g, `>>> ${g.victory}`)
}

exports.finish = function (state, result, message) {
	state.state = "game_over"
	state.active = "None"
	state.result = result
	state.victory = message
	/* 投降终局也给出当前分差表（renderEnd 依赖 view.scored） */
	if (!state.scored) {
		const rows = state.roles.map(function (p) { return { p: p, s: score_player(state, p) } })
		rows.sort(function (a, b) { return b.s.total - a.s.total })
		state.scored = rows.map(function (r) { return { p: r.p, total: r.s.total, detail: r.s.detail } })
	}
	state.log.push("", message)
	syncActive(state)
	return state
}

exports.query = function (state, player, q) {
	const g = state
	if (q === "issue") return data.ISSUES
	if (q === "events") return data.EVENTS.map(function (e) { return { id: e.id, name: e.name, zh: e.zh, inf: e.inf, crisis: e.crisis.kind, text: e.conf.text } })
	if (q === "strategies") return data.STRATEGIES
	if (q === "score") return g.roles.map(function (p) { return { p: p, s: score_player(g, p) } })
	return null
}

exports.static_view = {
	nations: data.NATIONS,
	regions: data.REGIONS,
	track: data.TRACK,
	demob: data.DEMOB_FOUR,
	strategies: data.STRATEGIES,
}

/* ============================================================================
 *  官方单人局（规则书 §20.1–20.10）
 *  势力战略图标 / 议题价值与 PIV（口径在 data.SOLO20_*，双端共用）/
 *  势力值与幸福度轨道 / 回合开始 1 VP / 中途换方 / 官方 bot 优先级 / 竞价表
 * ========================================================================== */
function solo_strengths(g) {
	// §20.2 势力值 = 控制议题星值总和 + 场上属于该方的势力战略标记数（不论议题由谁控制）
	const out = {}
	;["UK", "FR", "US"].forEach(function (p) {
		let stars = 0, toks = 0
		all_settled_issues(g).forEach(function (id) {
			const it = g.issues[id]
			if (it.ctrl === p) stars += id === data.GAME_END_ID ? 7 : data.ISSUE_BY_ID[id].vp
			;(it.strat || []).forEach(function (s) { if (data.SOLO20_tokenValuable(s, p)) toks++ })
		})
		out[p] = stars + toks
	})
	return out
}
function solo_strength_detail(g, p) {
	let stars = 0, toks = 0
	all_settled_issues(g).forEach(function (id) {
		const it = g.issues[id]
		if (it.ctrl === p) stars += id === data.GAME_END_ID ? 7 : data.ISSUE_BY_ID[id].vp
		;(it.strat || []).forEach(function (s) { if (data.SOLO20_tokenValuable(s, p)) toks++ })
	})
	return [{ label: "控制议题", vp: stars }, { label: "势力战略图标", vp: toks }]
}
/* 换方（§20.9）：议题被颠覆 → 玩家立即改控势力值最低的一方；并列由玩家选。
 * 返回 true = 需要玩家选择（已挂 soloAsk 并切到 solo_pick，调用方须暂停）。 */
function solo_change_faction(g) {
	const s = solo_strengths(g)
	let min = Infinity
	;["UK", "FR", "US"].forEach(function (p) { if (s[p] < min) min = s[p] })
	const tied = ["UK", "FR", "US"].filter(function (p) { return s[p] === min })
	if (tied.length === 1 && tied[0] === g.solo20.me) {
		log(g, `  · 议题被颠覆：${data.NATIONS[g.solo20.me].zh} 已是势力值最低（${min}），维持控制（§20.9）`)
		return false
	}
	if (tied.length > 1) {
		g.soloAsk = {
			kind: "change_faction",
			prompt: `议题被颠覆（§20.9）：势力值最低并列（各 ${min}），选择你接手的一方`,
			options: tied.map(function (p) { return { label: data.NATIONS[p].zh + "（势力值 " + min + "）", value: p } }),
			strengths: s,
		}
		g.decider = g.solo20.me
		g.state = "solo_pick"
		return true
	}
	solo_apply_faction(g, tied[0], s)
	return false
}
function solo_apply_faction(g, p, strengths) {
	const old = g.solo20.me
	if (p === old) return
	g.solo20.me = p
	g.bots = ["UK", "FR", "US"].filter(function (x) { return x !== p })
	const s = strengths || solo_strengths(g)
	log(g, `** 换方（§20.9）：你改控 ${data.NATIONS[p].zh}（势力值 ${s[p]}；原 ${data.NATIONS[old].zh} ${s[old]}）**`)
	// 正由原势力做的决策改由玩家继续（事件执行等）；其他 bot 的决策照旧
	if (g.decider === old) g.decider = p
	if (g.pend && g.pend.decider === old) g.pend.decider = p
}
/* §20.4：你的势力回合开始时，若势力值唯一最高（无并列）得 1 分；
 * 前提：每一方都至少控制 1 个议题（§20.4 Important Note）。达标即胜（§20.10）。 */
function solo_turn_start(g) {
	if (g.turnOwner !== g.solo20.me) return
	if (!["UK", "FR", "US"].every(function (p) { return (g.settled[p] || []).length > 0 })) return
	const s = solo_strengths(g)
	const me = g.solo20.me
	const others = ["UK", "FR", "US"].filter(function (p) { return p !== me })
	if (!(s[me] > s[others[0]] && s[me] > s[others[1]])) return
	g.solo20.vp++
	log(g, `** 势力回合开始（§20.4）：${data.NATIONS[me].zh} 势力值 ${s[me]} 唯一最高（${data.NATIONS[others[0]].zh} ${s[others[0]]} / ${data.NATIONS[others[1]].zh} ${s[others[1]]}）→ 玩家 +1 VP（${g.solo20.vp}/${g.solo20.target}）**`)
	if (g.solo20.vp >= g.solo20.target) finish_game(g, "solo20")
}
/* 平台座位（seat）与当前执掌势力（me）的授权桥接：换方后玩家用原座位行动 */
function soloIsMe(g, player) {
	if (!g.solo20) return false
	if (player !== g.solo20.seat) return false
	const actor = g.decider || g.turnOwner
	return actor === g.solo20.me
}
/* bot 结算的流程里，凡"由玩家决定"的环节 decider 都指向玩家（§20.6.2/6） */
function soloFlowDecider(g) {
	return (g.solo20 && g.settle && g.settle.soloBot) ? g.solo20.me : null
}

/* ---------- §20.5 军事优先级 ---------- */
function solo_forced_demob(g, p, happyDelta) {
	const h = (g.happy[p] === undefined ? 20 : g.happy[p]) + (happyDelta || 0)
	return data.militaryCap(h) < mil_total(g, p)
}
function solo_best_demob_gain(g) {
	for (let i = 0; i < g.demob.length; i++) if (!g.demob[i].by) return g.demob[i].n
	return 1
}
function soloMilAction(g, p) {
	// 返回 {kind:"deploy", arg:"rid|col"} | {kind:"demob"} | null（§20.5 军事 1–3）
	if (g.mil[p] && g.mil[p].avail > 0) {
		const want = []
		REGION_IDS.forEach(function (rid) {
			if (g.regions[rid].unrest < 4) return
			if (g.mil[p].dep[rid]) return   // 该区域已有己方军队：每方每区域只放 1 支，跳过（否则 deploy 会被判无效）
			const mine = issues_in_region(g, p, rid)
			if (!mine) return
			let max = 0
			;["UK", "FR", "US"].forEach(function (q) { max = Math.max(max, issues_in_region(g, q, rid)) })
			if (mine >= max) want.push(rid)   // 该区域议题最多或并列最多 → 起义可能波及己方
		})
		if (want.length) {
			const rid = soloPickRegion(g, p, want)
			// 放第 7 列；会导致强制复员或被占 → 第 8 列；也被占 → 不部署（§20.5.1）
			let col = 0
			if (!is_occupied(g, rid, 7) && !solo_forced_demob(g, p, -(data.TRACK.deploy[7].unhappy || 0))) col = 7
			else if (!is_occupied(g, rid, 8)) col = 8
			if (col) return { kind: "deploy", arg: rid + "|" + col }
		}
	}
	if (mil_total(g, p) > 0) {
		// §20.5.2：距强制复员 1–2 点幸福度，且有 ≥2 幸福度的复员格 → 复员
		const h = g.happy[p] === undefined ? 20 : g.happy[p]
		const near = data.militaryCap(h - 1) < data.militaryCap(h) || data.militaryCap(h - 2) < data.militaryCap(h)
		if (near && solo_best_demob_gain(g) >= 2) return { kind: "demob" }
	}
	return null
}
function soloPickRegion(g, p, regions) {
	// §20.5.3：议题最多的区域 → 星值最高 → 各掷骰取高
	const cnt = regions.map(function (rid) { return { rid: rid, n: issues_in_region(g, p, rid) } })
	let maxN = -1
	cnt.forEach(function (c) { if (c.n > maxN) maxN = c.n })
	let best = cnt.filter(function (c) { return c.n === maxN }).map(function (c) { return c.rid })
	if (best.length > 1) {
		const starOf = function (rid) {
			let v = 0
			all_settled_issues(g).forEach(function (id) {
				if (g.issues[id].ctrl === p && data.ISSUE_BY_ID[id].region === rid) v = Math.max(v, data.ISSUE_BY_ID[id].vp)
			})
			return v
		}
		let maxV = -1
		best.forEach(function (rid) { if (starOf(rid) > maxV) maxV = starOf(rid) })
		best = best.filter(function (rid) { return starOf(rid) === maxV })
	}
	if (best.length > 1) {
		let win = best[0], wd = -1
		best.forEach(function (rid) {
			const d = roll_die(g)
			log(g, `  · [bot] ${region_zh(rid)} 部署选区掷骰 ${d}`)
			if (d > wd) { wd = d; win = rid }
		})
		return win
	}
	return best[0]
}

/* ---------- §20.5 政治优先级 ---------- */
function soloPairFeasible(g, p) {
	const avail = g.infl[p].avail
	const list = g.table.concat(g.waiting)
	for (let i = 0; i < list.length; i++) {
		for (let j = i + 1; j < list.length; j++) {
			if (needFor(g, p, list[i]) + needFor(g, p, list[j]) <= avail) return true
		}
	}
	return false
}
function soloHasAnythingToRecover(g, p) {
	// "可回收" = 耗尽区有影响力、或场上有已部署军队。可用军队不算——
	// 回收行动不会把可用军队再变成可用军队，旧写法把它算进来会让下面"跳政治行动"
	// 的分支被跳过，bot_choose 返回 null，botLoop 停在回合态 → 真人无权行动、整局卡死（v1.0.5 修）
	return g.infl[p].exh > 0 || !!(g.mil[p] && Object.keys(g.mil[p].dep).length > 0)
}
function soloBotTurn(g, p, v) {
	// 规则书 §20.5 Bot 行动优先级（官方脚本；与 §20.11 练习 AI 完全不同）
	if (hasAct(v, "end_turn")) {
		// 政治行动已完成：军事条件再查一次（§20.5.4），然后结束回合
		if (!g.didMilitary) {
			const mil = soloMilAction(g, p)
			if (mil) return mil.kind === "deploy" ? mk("mil_deploy") : mk("mil_demob")
		}
		return mk("end_turn")
	}
	if (g.didPolitical) return null
	// §20.5.4：回合开始时满足任一军事条件 → 先军事后政治
	if (!g.didMilitary) {
		const mil = soloMilAction(g, p)
		if (mil) return mil.kind === "deploy" ? mk("mil_deploy") : mk("mil_demob")
	}
	// 政治 1：自己领先的桌面议题 → 结算（PIV 最高；并列玩家选；不领先则不结算）
	const winning = (actList(v, "pol_settle") || []).filter(function (id) { return issue_leader(g, id) === p })
	if (winning.length) return soloBotSettleChoice(g, p, winning)
	// 政治 2：放置——两个议题由玩家选（bot 必须能两处都领先，只放最少数量）
	if (hasAct(v, "pol_place") && soloPairFeasible(g, p)) return soloAskPlace(g, p)
	// 政治 3：回收 6 影响力 + 全部军队（照常）
	if (hasAct(v, "pol_reclaim")) return mk("pol_reclaim")
	// 政治 4：无可回收 → 结算另一个 bot 领先的桌面议题；没有则本回合不执行政治行动
	if (!soloHasAnythingToRecover(g, p)) {
		const otherWin = (actList(v, "pol_settle") || []).filter(function (id) {
			const l = issue_leader(g, id)
			return l && l !== p && g.bots.indexOf(l) >= 0
		})
		if (otherWin.length) return soloBotSettleChoice(g, p, otherWin)
		if (hasAct(v, "solo_bot_pass")) return mk("solo_bot_pass")
	}
	// 兜底（有可回收却走到这里）：回收
	if (hasAct(v, "pol_reclaim")) return mk("pol_reclaim")
	return null
}
function soloBotSettleChoice(g, p, ids) {
	// §20.5 政治 1：多个可选 → PIV 最高；仍并列 → 玩家选
	let best = -1
	ids.forEach(function (id) { best = Math.max(best, data.SOLO20_piv(data.ISSUE_BY_ID[id], p)) })
	const top = ids.filter(function (id) { return data.SOLO20_piv(data.ISSUE_BY_ID[id], p) === best })
	if (top.length === 1) return mk("pol_settle", top[0])
	g.soloAsk = {
		kind: "settle_issue",
		prompt: `[bot] ${data.NATIONS[p].zh} 可结算的议题 PIV 并列（${best}）：请替它选一个（§20.5 政治 1）`,
		options: top.map(function (id) { return { label: data.ISSUE_BY_ID[id].zh + "（PIV " + best + "）", value: id } }),
		bot: p,
	}
	g.decider = g.solo20.me
	g.state = "solo_pick"
	return null
}
function soloAskPlace(g, p) {
	// §20.5 政治 2：bot 放置影响力的两个议题由玩家选（约束：bot 必须能两处都领先）
	const avail = g.infl[p].avail
	const list = g.table.concat(g.waiting)
	const okA = list.filter(function (a) {
		return list.some(function (b) { return b !== a && needFor(g, p, a) + needFor(g, p, b) <= avail })
	})
	if (!okA.length) return null   // 理论不可达（soloPairFeasible 已查过）
	g.soloAsk = {
		kind: "place_a",
		prompt: `[bot] ${data.NATIONS[p].zh} 选择放置影响力：请为它选第一个议题（bot 只放取得领先的最少数量，§20.5 政治 2）`,
		options: okA.map(function (id) { return { label: data.ISSUE_BY_ID[id].zh, value: id } }),
		bot: p,
	}
	g.decider = g.solo20.me
	g.state = "solo_pick"
	return null
}
/* §20.6.1：bot 结算选项 = PIV 最高；并列选对己方幸福度损失最小；仍并列玩家选 */
function soloBotOption(g, p, v) {
	const isSettle = hasAct(v, "pick_option")
	const list = actList(v, isSettle ? "pick_option" : "pick") || []
	if (!list.length) return null
	// 议题按状态取：uprising_option 一定是被颠覆的议题（起义可发生在结算流程的危机期间，
	// 此时 g.settle.issue 是正在结算的议题，不能用来找卡面——否则选项索引越界）
	const id = isSettle ? (g.settle && g.settle.issue) : (g.uprising && g.uprising.issue)
	const def = data.ISSUE_BY_ID[id]
	if (!def) return null
	let best = -1
	list.forEach(function (i) { best = Math.max(best, data.SOLO20_optionValue(def, def.options[i], p)) })
	let top = list.filter(function (i) { return data.SOLO20_optionValue(def, def.options[i], p) === best })
	if (top.length > 1) {
		let least = Infinity
		top.forEach(function (i) { least = Math.min(least, data.SOLO20_optionUnhappy(def.options[i], p)) })
		top = top.filter(function (i) { return data.SOLO20_optionUnhappy(def.options[i], p) === least })
	}
	if (top.length === 1) return mk(isSettle ? "pick_option" : "pick", top[0])
	g.soloAsk = {
		kind: "solo_option",
		prompt: `[bot] ${data.NATIONS[p].zh} 结算 ${def.zh}：选项价值并列（${best}），请替它选一个（§20.6.1）`,
		options: top.map(function (i) { return { label: def.options[i].label, value: i } }),
		bot: p,
		mode: isSettle ? "settle" : "uprising",
	}
	g.decider = g.solo20.me
	g.state = "solo_pick"
	return null
}
/* §20.7：bot 起义骰修正——起义会波及己方（该区域议题最多/并列最多）则 −1，否则 +1 */
function soloBotMod(g, p) {
	const rid = g.uprising.current
	const mine = issues_in_region(g, p, rid)
	let max = 0
	;["UK", "FR", "US"].forEach(function (q) { max = Math.max(max, issues_in_region(g, q, rid)) })
	return mine >= max ? -1 : 1
}
/* 标记骰点方向（E-3 的 "Add or Subtract"）：口径同 soloBotMod——起义会波及自己就压低骰点。
 * 这一步发生在 next_uprising_region 之前，current 还没设，用 regions[0]。 */
function botTokenSign(g, p) {
	const u = g.uprising
	const rid = (u.regions && u.regions[0]) || u.current
	if (!rid) return 1
	const mine = issues_in_region(g, p, rid)
	let max = 0
	g.roles.forEach(function (q) { max = Math.max(max, issues_in_region(g, q, rid)) })
	return mine >= max ? -1 : 1
}
/* §20.8：bot 竞价。军队单位数查表（可用 3→2、2→1、1→1）；区域内有军队则用（算 2 点强度）；
 * 影响力 = 该议题的 PIV，超过可用则出最大值。 */
function soloBotBid(g, p) {
	// 英文原版 §20.8 表头是 "Total Military Units"（可用 + 耗尽 + 已部署的总数），不是仅可用数。
	// 中文书译作「可用军队总数」；2026-10-27 用户拍板跟英文原版。
	const total = mil_total(g, p)
	const units = total >= 3 ? 2 : (total >= 1 ? 1 : 0)
	const inRegion = g.mil[p] && g.mil[p].dep[g.uprising.region] ? 1 : 0
	let mil = units === 0 ? 0 : units + inRegion
	// 能出的只有「可用军队 + 区域内那支（算 2）」；目标值超出可出范围时退到最大的合法值
	while (mil > 0 && !bid_legal(g, p, g.uprising.region, mil)) mil--
	let inf = data.SOLO20_piv(data.ISSUE_BY_ID[g.uprising.issue], p)
	if (inf > g.infl[p].avail) inf = g.infl[p].avail
	if (mil === 0 && inf === 0) return null   // 出不起价 = 放弃
	return { by: p, mil: mil, inf: inf }
}
/* §20.6.3：bot 推进议题——自己领先的（并列玩家选）；没有则完全没有影响力的（并列玩家选）；否则玩家任选 */
function soloBotAdvanceOptions(g) {
	const p = g.turnOwner
	const win = g.waiting.filter(function (id) { return issue_leader(g, id) === p })
	if (win.length) return win
	const noInf = g.waiting.filter(function (id) {
		let n = 0
		for (const q in g.issues[id].inf) n += g.issues[id].inf[q]
		return n === 0
	})
	if (noInf.length) return noInf
	return g.waiting.slice()
}
/* §20.6.5：bot 补充议题 = 牌库顶 1 张进等候室，再 1 张进弃牌堆；
 * 冲刺终点被弃置则与刚进等候室的交换（after_add_issue 共用逻辑）。 */
function soloBotReplenish(g) {
	if (!g.deck.length) { finish_game(g, "deck"); return }
	const a = g.deck.shift()
	g.waiting.push(a)
	log(g, `  · [bot 补充] ${data.ISSUE_BY_ID[a].zh} 从牌库顶进入等候室`)
	if (g.deck.length >= 1) {
		const b = g.deck.shift()
		g.discard.unshift(b)
		log(g, `  · [bot 补充] ${data.ISSUE_BY_ID[b].zh} 从牌库顶进入弃牌堆`)
	}
	after_add_issue(g)
}

/* ---------- solo_pick：§20 里所有"由玩家选择"的统一入口 ---------- */
states.solo_pick = {
	inactive: "等待玩家替 bot 决定…",
	prompt(res) {
		const a = game.soloAsk
		if (!a) { res.prompt("…"); return }
		res.prompt(a.prompt)
		a.options.forEach(function (o, i) { res.action("pick", i) })
	},
	pick(i) {
		const g = game
		const a = g.soloAsk
		if (!a) return
		const opt = a.options[Number(i)]
		if (!opt) return
		g.soloAsk = null
		g.decider = null
		soloAskDispatch(g, a, opt)
	},
}
function soloAskDispatch(g, a, opt) {
	const bot = a.bot || (g.solo20 && g.solo20.me)
	switch (a.kind) {
		case "change_faction":
			solo_apply_faction(g, opt.value, a.strengths)
			if (a.resume && a.resume.kind === "start_bid") start_bid(g, a.resume.issueId, true)
			else { g.state = "turn"; g.decider = null }
			break
		case "settle_issue":
			// 复用真实动作：didPolitical/封存/日志路径与人工结算完全一致。
			// 动作挂在 states.turn 上——先拨回回合态再回放；decider 指向执行动作的 bot
			// （回放时 solo_pick.pick 已清 decider，若结算发起方是玩家（turnOwner=玩家）、
			//  控制方是 bot，授权必须落在 bot 身上而不是回退到 turnOwner）
			g.decider = bot
			g.state = "turn"
			applyAction(g, bot, "pol_settle", opt.value, true)
			break
		case "solo_option":
			// pick_option / pick 分别挂在 settle_option / uprising_option 上；同上，decider 指回 bot
			g.decider = bot
			g.state = a.mode === "settle" ? "settle_option" : "uprising_option"
			applyAction(g, bot, a.mode === "settle" ? "pick_option" : "pick", opt.value, true)
			break
		case "place_a": {
			const avail = g.infl[bot].avail
			const list = g.table.concat(g.waiting)
			const okB = list.filter(function (b) {
				return b !== opt.value && needFor(g, bot, opt.value) + needFor(g, bot, b) <= avail
			})
			g.soloAsk = {
				kind: "place_b",
				prompt: `[bot] ${data.NATIONS[bot].zh} 放置：已选 ${data.ISSUE_BY_ID[opt.value].zh}（需至少 ${Math.max(1, needFor(g, bot, opt.value))}），请选第二个议题`,
				options: okB.map(function (id) { return { label: data.ISSUE_BY_ID[id].zh, value: id } }),
				bot: bot,
				placeA: opt.value,
			}
			g.decider = g.solo20.me
			g.state = "solo_pick"
			break
		}
		case "place_b": {
			// 走真实放置状态机：pol_place（回合态）→ 写入两个议题 → amount 放最少
			g.decider = bot
			g.state = "turn"
			applyAction(g, bot, "pol_place", null, true)
			if (g.state !== "place_1" || !g.place) break
			const n1 = Math.max(1, needFor(g, bot, a.placeA))
			const n2 = Math.max(1, needFor(g, bot, opt.value))
			g.place.picks = [{ id: a.placeA, n: n1 }, { id: opt.value, n: n2 }]
			g.state = "place_count"
			applyAction(g, bot, "amount", n1 + "|" + n2, true)
			break
		}
		case "bid_winner": {
			const b = g.uprising && g.uprising.bid
			if (b && a.ctx) {
				b.best = { by: opt.value, mil: a.ctx.mil, inf: a.ctx.inf }
				log(g, `  · 玩家选择：${data.NATIONS[opt.value].zh} 赢得竞价（并列出价，§20.8）`)
				resolve_bid(g)
			}
			break
		}
	}
}


/* ============================================================================
 *  AI 引擎（单人局）
 *  设计原则：AI 只从 view.actions 暴露的合法动作里挑，任何状态都不会走出
 *  规则外动作；挑不出动作或动作被服务端判为无效时，立刻停手交回玩家。
 * ========================================================================== */
function vpOf(id) {
	if (!id) return 0
	if (id === data.GAME_END_ID) return 7
	const def = data.ISSUE_BY_ID[id]
	return def ? def.vp : 0
}
function hasAct(v, n) { return !!(v.actions && Object.prototype.hasOwnProperty.call(v.actions, n)) }
function actList(v, n) {
	if (!v.actions || !Object.prototype.hasOwnProperty.call(v.actions, n)) return null
	const a = v.actions[n]
	if (a === 1) return []
	return Array.isArray(a) ? a : [a]
}
function mk(action, arg) {
	return (arg === undefined || arg === null) ? { action: action } : { action: action, arg: arg }
}
function scoreTotal(g, p) {
	if (p === "US" || g.roles.indexOf(p) < 0) return 0
	return score_player(g, p).total
}
function needFor(g, who, id) {
	const it = g.issues[id]
	let maxOther = 0
	for (const q in it.inf) if (q !== who && it.inf[q] > maxOther) maxOther = it.inf[q]
	const mine = it.inf[who] || 0
	if (mine > maxOther) return 1
	return Math.max(1, maxOther - mine + 1)
}

/* 选项效果估值（结算议题 / 起义后重选） */
function botEffScore(actor, effs) {
	let s = 0
	;(effs || []).forEach(function (e) {
		if (e.t === "happy") {
			if (e.p === actor || e.p === "self" || e.p === "each") s += e.n
			else if (e.p === "chosen" || e.p === "lowest") s += e.n * 0.3
			else s -= e.n * 0.8
		} else if (e.t === "strat") {
			if (e.who === "ANY") s += 0.6
			else if (e.who === actor) s += 2
			else if (!e.who) s += 1
			else s -= 1.2
		} else if (e.t === "unrest") {
			s -= e.n * 0.25
		}
	})
	return s
}

/* 步骤估值（choice 类事件） */
function botStepScore(actor, steps) {
	let s = 0
	;(steps || []).forEach(function (st) {
		if (st.q === "happy") {
			if (st.p === "self" || st.p === actor) s += st.n
			else if (st.p === "lowest") s += st.n * 0.3
			else s -= st.n * 0.8
		} else if (st.q === "infl") {
			const neg = st.mode === "exhaust" || st.n < 0
			if (st.p === "self") s += neg ? -2 : 2
			else s += neg ? 1.5 : -1.5
		} else if (st.q === "unrest") {
			s -= st.n * 0.3
		} else if (st.q === "keg") {
			s -= st.n * 0.6
		} else if (st.q === "recover_all") {
			s += 1
		}
	})
	return s
}

function botPickIssue(g, who, ids) {
	if (!ids || !ids.length) return null
	let best = null, bs = -1e9
	ids.forEach(function (id) {
		if (!data.ISSUE_BY_ID[id]) return
		let sc = vpOf(id) * 2
		if (g.table.indexOf(id) >= 0) sc += 2
		if (g.state === "place_1" || g.state === "place_2" || g.state === "us_place_1" || g.state === "us_place_2") {
			sc -= needFor(g, who, id) * 0.8
		}
		if (g.issues[id] && g.issues[id].ctrl === who) sc += 1
		if (sc > bs) { bs = sc; best = id }
	})
	return best
}

/* ---------- 主回合 ---------- */
function botPlaceValue(g, p) {
	const avail = g.infl[p].avail
	const list = g.table.concat(g.waiting)
	let best = 0
	for (let i = 0; i < list.length; i++) {
		for (let j = i + 1; j < list.length; j++) {
			const na = Math.max(1, place_need(g, list[i], 0))
			const nb = Math.max(1, place_need(g, list[j], 0))
			if (na + nb > avail) continue
			let v = vpOf(list[i]) + vpOf(list[j]) - (na + nb) * 0.4
			if (g.table.indexOf(list[i]) >= 0) v += 1
			if (g.table.indexOf(list[j]) >= 0) v += 1
			if (v > best) best = v
		}
	}
	return best
}
function botDeployWanted(g, p) {
	if (g.happy[p] === undefined) return false
	if (g.happy[p] < 18) return false
	if (!g.mil[p] || g.mil[p].avail <= 0) return false
	for (const rid in g.regions) {
		if (g.regions[rid].unrest < 6) continue
		for (let col = 5; col <= 8; col++) if (!is_occupied(g, rid, col)) return true
	}
	return false
}

function botTurn(g, actor, v) {
	const p = actor
	if (hasAct(v, "end_turn")) {
		// 政治行动已完成：只在动荡失控时用一次军事行动，然后结束回合
		if (hasAct(v, "mil_deploy") && botDeployWanted(g, p)) {
			return mk("mil_deploy")
		}
		if (hasAct(v, "mil_demob") && g.happy[p] < 17 && mil_total(g, p) > 0) {
			return mk("mil_demob")
		}
		return mk("end_turn")
	}
	// 1. 已经领先的桌面议题 → 立刻结算锁定
	const settles = actList(v, "pol_settle") || []
	const locked = settles.filter(function (id) { return issue_leader(g, id) === p })
	if (locked.length) return mk("pol_settle", botPickIssue(g, p, locked))
	// 2. 能靠放置拿到桌面议题多数 → 放置
	if (hasAct(v, "pol_place") && botPlaceValue(g, p) > 0) return mk("pol_place")
	// 3. 还有可结算议题 → 结算价值最高的
	if (settles.length) return mk("pol_settle", botPickIssue(g, p, settles))
	// 4. 回收
	if (hasAct(v, "pol_reclaim")) return mk("pol_reclaim")
	if (hasAct(v, "pol_place")) return mk("pol_place")
	if (hasAct(v, "stuck_pass")) return mk("stuck_pass")
	return null
}

function botDeployTarget(g, v) {
	const opts = actList(v, "deploy")
	if (!opts || !opts.length) return null
	let best = null, bs = -1e9
	opts.forEach(function (a) {
		const parts = String(a).split("|")
		const rid = parts[0], col = Number(parts[1])
		const u = g.regions[rid] ? g.regions[rid].unrest : 0
		const sc = u * 2 - col
		if (sc > bs) { bs = sc; best = a }
	})
	return best
}
function botDeployPick(g, v) {
	const t = botDeployTarget(g, v)
	if (t) return mk("deploy", t)
	if (hasAct(v, "cancel")) return mk("cancel")
	return null
}
/* 会议事件里的额外部署（E-45 下半）：AI 优先用可用军队部署；
 * 没有可用军队时改为移动已部署军队（同区换格或跨区调动）。 */
function botMoveTarget(g, v) {
	const list = actList(v, "move") || []
	if (!list.length) return null
	let best = null, bs = -1e9
	list.forEach(function (a) {
		const p = String(a).split("|")
		const rid = p.length >= 3 ? p[1] : p[0]
		const col = Number(p.length >= 3 ? p[2] : p[1])
		const u = g.regions[rid] ? g.regions[rid].unrest : 0
		const sc = u * 2 - col
		if (sc > bs) { bs = sc; best = a }
	})
	return best
}
function botPendDeploy(g, v) {
	const t = botDeployTarget(g, v)
	if (t) return mk("deploy", t)
	const m = botMoveTarget(g, v)
	if (m) return mk("move", m)
	return null
}
function botDemob(g, v) {
	if (hasAct(v, "demob_avail")) return mk("demob_avail")
	if (hasAct(v, "demob_exh")) return mk("demob_exh")
	const deps = actList(v, "demob_dep") || []
	if (deps.length) return mk("demob_dep", deps[0])
	if (hasAct(v, "cancel")) return mk("cancel")
	return null
}
function botAmount(g, v) {
	const list = actList(v, "amount")
	if (list && list.length) {
		let best = null, bs = 1e9
		list.forEach(function (s) {
			const parts = String(s).split("|")
			const sum = Number(parts[0]) + (parts.length > 1 ? Number(parts[1]) : 0)
			if (sum < bs) { bs = sum; best = s }
		})
		if (best !== null) return mk("amount", best)
	}
	if (hasAct(v, "bail")) return mk("bail")
	return null
}
function botReclaim(g, v) {
	const list = actList(v, "set_inf") || []
	const maxN = list.length ? Math.max.apply(null, list.map(Number)) : 0
	const cur = (g.reclaim && g.reclaim.inf) || 0
	if (maxN > cur) return mk("set_inf", maxN)
	return mk("confirm")
}

/* ---------- 二人局的美国 ---------- */
function botUsAct(g, actor, v) {
	if (hasAct(v, "us_place")) return mk("us_place")
	if (hasAct(v, "us_reclaim")) return mk("us_reclaim")
	const st = actList(v, "us_settle")
	if (st && st.length) return mk("us_settle", botPickIssue(g, "US", st))
	if (hasAct(v, "us_skip")) return mk("us_skip")
	return null
}
function botUsReclaim(g, v) {
	const list = actList(v, "own") || []
	const maxK = list.length ? Math.max.apply(null, list.map(Number)) : 0
	const cur = (g.usRec && g.usRec.own) || 0
	if (maxK > cur) return mk("own", maxK)
	return mk("confirm")
}

/* ---------- 结算 / 事件 ---------- */
function botOptionPick(g, actor, v) {
	const isPickOption = hasAct(v, "pick_option")
	const list = actList(v, isPickOption ? "pick_option" : "pick") || []
	if (!list.length) return null
	// 议题按状态取（v104 顺带修：uprising_option 期间 g.settle 可能还挂着正在结算的议题，
	// 旧的"先 settle 后 uprising"解析会拿错卡面）
	const id = isPickOption ? (g.settle && g.settle.issue) : (g.uprising && g.uprising.issue)
	const def = data.ISSUE_BY_ID[id]
	if (!def) return mk(isPickOption ? "pick_option" : "pick", list[0])
	let best = list[0], bs = -1e9
	list.forEach(function (i) {
		const o = def.options[i]
		if (!o) return
		const sc = botEffScore(actor, o.eff || [])
		if (sc > bs) { bs = sc; best = i }
	})
	return mk(isPickOption ? "pick_option" : "pick", best)
}
function botAdvanceEvent(g, v) {
	const list = actList(v, "adv_event")
	if (list && list.length) return mk("adv_event", list[0])
	if (hasAct(v, "skip_adv_event")) return mk("skip_adv_event")
	return null
}
/* 机动危机（E-44/E-45/E-46）：AI 默认——有耗尽区军队则移回 1 支（纯收益，不损失盘面存在），
 * 否则跳过（保守：不把已部署军队从盘面撤走）。玩家可自行选择部署或跳过。 */
function botMilRecall(g, v) {
	const mr = g.milRecall
	if (!mr || !mr.opts) return null
	const exh = mr.opts.filter(function (o) { return o.src === "exh" })[0]
	if (exh) return mk("recall", exh.arg)
	return mk("recall", "skip")
}
function botAddIssue(g, v) {
	if (hasAct(v, "draw_two") && g.deck.length >= 2) return mk("draw_two")
	const list = actList(v, "from_discard") || []
	let best = null, bs = -1e9
	list.forEach(function (i) {
		if (i > g.infl[g.turnOwner].avail) return
		const id = g.discard[i]
		if (!id) return
		const sc = vpOf(id) - i * 0.8
		if (sc > bs) { bs = sc; best = i }
	})
	if (best !== null) return mk("from_discard", best)
	if (hasAct(v, "deck_empty")) return mk("deck_empty")
	return null
}
function botChoicePick(g, actor, v) {
	const list = actList(v, "choose") || []
	if (!list.length) return null
	let best = list[0], bs = -1e9
	list.forEach(function (i) {
		const o = g.choice && g.choice.options[i]
		if (!o) return
		let sc = botStepScore(actor, o.steps)
		if (g.choice.cost && g.choice.cost.infl) sc -= g.choice.cost.infl * 0.6
		if (sc > bs) { bs = sc; best = i }
	})
	return mk("choose", best)
}
function botPickPlayer(g, actor, v) {
	const list = actList(v, "pick") || []
	if (!list.length) return null
	let best = list[0], bs = -1e9
	list.forEach(function (p) {
		const sc = (p === actor ? -2 : 0) + scoreTotal(g, p)
		if (sc > bs) { bs = sc; best = p }
	})
	return mk("pick", best)
}
function botEachPick(g, v) {
	const list = actList(v, "choose") || []
	if (!list.length) return null
	const who = g.eachQ && g.eachQ.who
	let best = list[0], bs = -1e9
	list.forEach(function (i) {
		const o = g.eachQ.options[i]
		if (!o) return
		const sc = botStepScore(who, o.steps)
		if (sc > bs) { bs = sc; best = i }
	})
	return mk("choose", best)
}
function botTwoRegions(g, actor, v) {
	const c = g.choice
	if (c && c.stage === "player") {
		const list = actList(v, "pick") || []
		if (!list.length) return null
		let best = list[0], bs = -1e9
		list.forEach(function (i) {
			const p = c.options[i].pick
			const sc = (p === actor ? -2 : 0) + scoreTotal(g, p)
			if (sc > bs) { bs = sc; best = i }
		})
		return mk("pick", best)
	}
	const t = g.twoRegions
	if (t && t.regions.length < 2) {
		const list = actList(v, "region") || []
		let best = null, bs = -1e9
		list.forEach(function (rid) {
			if (t.regions.indexOf(rid) >= 0) return
			const sc = g.regions[rid].unrest
			if (sc > bs) { bs = sc; best = rid }
		})
		if (best) return mk("region", best)
	}
	if (hasAct(v, "confirm")) return mk("confirm")
	return null
}

/* ---------- 起义 / 竞价 / 战略卡 ---------- */
function botUprisingPlayer(g, actor, v) {
	const list = actList(v, "pick") || []
	if (!list.length) return null
	let best = list[0], bs = -1e9
	list.forEach(function (p) {
		const sc = (p === actor ? -2 : 0) + scoreTotal(g, p)
		if (sc > bs) { bs = sc; best = p }
	})
	return mk("pick", best)
}
function botUnsettle(g, actor, v) {
	const list = actList(v, "pick") || []
	let best = null, bs = -1e9
	list.forEach(function (id) {
		const it = g.issues[id]
		if (!it || it.ctrl === actor) return
		const sc = vpOf(id) + (it.ctrl ? 1 : 0)
		if (sc > bs) { bs = sc; best = id }
	})
	if (best) return mk("pick", best)
	if (hasAct(v, "skip")) return mk("skip")
	return null
}
function botBid(g, actor, v) {
	const u = g.uprising
	const b = u && u.bid
	if (!b) return null
	const p = actor
	const val = vpOf(u.issue)
	const myInfl = g.infl[p].avail
	const myMil = max_bid_mil(g, p, u.region)
	if (!b.best) {
		if (myInfl >= 1 && val >= 2) return mk("bid", "0|1")
		return mk("pass")
	}
	let m = b.best.mil, i = b.best.inf + 1
	if (i > myInfl) { m = b.best.mil + 1; i = 0 }
	if (!bid_legal(g, p, u.region, m) || i > myInfl) return mk("pass")
	// 投入上限：不超过议题价值 + 2
	if (m * 1.5 + i > val + 2) return mk("pass")
	return mk("bid", m + "|" + i)
}
function botStrategy(g, actor, v) {
	const list = actList(v, "pick") || []
	if (!list.length) return null
	let best = list[0], bs = -1e9
	list.forEach(function (id) {
		const card = data.STRAT_BY_ID[id]
		if (!card) return
		let sc = 0
		;(card.conds || []).forEach(function (c) { sc += cond_vp(g, actor, c) })
		if (sc > bs) { bs = sc; best = id }
	})
	return mk("pick", best)
}

/* ---------- 分派 ---------- */
function soloBotDeployPick(g, v) {
	// §20.5.1 的部署参数在 soloMilAction 里算好（第 7 列 → 第 8 列回退 → 不部署）
	const mil = soloMilAction(g, g.decider || g.turnOwner)
	if (mil && mil.kind === "deploy") return mk("deploy", mil.arg)
	if (hasAct(v, "cancel")) return mk("cancel")
	return null
}
function botChoose(g, actor, v) {
	if (!v || !v.actions) return null
	// AI 不主动发起谈判交易（deal_offer 一律不选）；待成交交易由 botRespondDeal 专门处理
	const acts = {}
	Object.keys(v.actions).forEach(function (k) { if (k.indexOf("deal_") !== 0) acts[k] = v.actions[k] })
	if (!Object.keys(acts).length) return null
	v = Object.assign({}, v, { actions: acts })
	const st = v.state
	let pick = null
	if (st === "turn") pick = g.solo20 ? soloBotTurn(g, actor, v) : botTurn(g, actor, v)
	else if (st === "place_1") { const a = botPickIssue(g, actor, actList(v, "pick1")); pick = a ? mk("pick1", a) : null }
	else if (st === "place_2") { const a = botPickIssue(g, actor, actList(v, "pick2")); pick = a ? mk("pick2", a) : null }
	else if (st === "place_count") pick = botAmount(g, v)
	else if (st === "reclaim") pick = botReclaim(g, v)
	else if (st === "us_act") pick = botUsAct(g, actor, v)
	else if (st === "us_place_1") { const a = botPickIssue(g, "US", actList(v, "pick1")); pick = a ? mk("pick1", a) : null }
	else if (st === "us_place_2") { const a = botPickIssue(g, "US", actList(v, "pick2")); pick = a ? mk("pick2", a) : null }
	else if (st === "us_reclaim") pick = botUsReclaim(g, v)
	else if (st === "deploy_pick") pick = g.solo20 ? soloBotDeployPick(g, v) : botDeployPick(g, v)
	else if (st === "demob_pick" || st === "pend_demob") pick = botDemob(g, v)
	else if (st === "pend_deploy") pick = botPendDeploy(g, v)
	else if (st === "settle_option" || st === "uprising_option") pick = g.solo20 ? soloBotOption(g, actor, v) : botOptionPick(g, actor, v)
	else if (st === "pick_naval") {
		// 英/美任选：自己的旗就选自己，否则默认英国（国旗在你控制的议题上才计分）
		pick = mk("naval_owner", actor === "US" ? "US" : "UK")
	}
	else if (st === "settle_event") pick = hasAct(v, "do_event") ? mk("do_event") : mk("skip")
	else if (st === "advance_issue") { const a = botPickIssue(g, actor, actList(v, "adv_issue")); pick = a ? mk("adv_issue", a) : null }
	else if (st === "advance_event") pick = botAdvanceEvent(g, v)
	else if (st === "adv_event_inf") pick = g.infl[actor].avail >= 4 ? mk("place_inf") : mk("no_inf")
	else if (st === "add_issue") pick = botAddIssue(g, v)
	else if (st === "add_issue_pick") { const a = botPickIssue(g, actor, actList(v, "choose")); pick = a ? mk("choose", a) : null }
	else if (st === "draw_event") pick = mk("draw")
	else if (st === "choice") pick = botChoicePick(g, actor, v)
	else if (st === "pick_player") pick = botPickPlayer(g, actor, v)
	else if (st === "each_choice") pick = botEachPick(g, v)
	else if (st === "mil_recall") pick = botMilRecall(g, v)
	else if (st === "two_regions") pick = botTwoRegions(g, actor, v)
	else if (st === "uprising_mod") pick = g.solo20 ? mk("mod", soloBotMod(g, actor)) : mk("mod", 0)
	else if (st === "uprising_token") pick = mk("token_sign", botTokenSign(g, actor))
	else if (st === "uprising_choose_player") pick = botUprisingPlayer(g, actor, v)
	else if (st === "uprising_choose_issue") { const a = botPickIssue(g, actor, actList(v, "pick")); pick = a ? mk("pick", a) : null }
	else if (st === "unsettle_pick") pick = botUnsettle(g, actor, v)
	else if (st === "bid") pick = g.solo20 ? null : botBid(g, actor, v)   // §20.8：solo 竞价的 bot 出价已在 start_bid 定死，只剩玩家决策
	else if (st === "strategy_pick") pick = botStrategy(g, actor, v)
	if (!pick || !pick.action) return null
	return pick
}

/* 局面指纹：包含所有"只改暂存字段、不写日志"的选择（回收数量、美国代收、两区域勾选） */
function botSig(g) {
	return g.state + "|" + (g.decider || "") + "|" + (g.turnOwner || "") + "|" + g.log.length + "|" +
		(g.reclaim ? String(g.reclaim.inf) + "/" + (g.reclaim.dep || []).join(",") : "") + "|" +
		(g.usRec ? String(g.usRec.own) : "") + "|" +
		(g.place ? (g.place.picks || []).map(function (x) { return x.id + ":" + x.n }).join(",") : "") + "|" +
		(g.twoRegions ? (g.twoRegions.regions || []).join(",") : "")
}

/* 执行一步 AI；返回 ok / invalid / none */
function botStep(g, actor) {
	const v = exports.view(g, actor)
	const pick = botChoose(g, actor, v)
	if (!pick) return "none"
	const before = botSig(g)
	const n = g.log.length
	applyAction(g, actor, pick.action, pick.arg, true)
	const added = g.log.slice(n)
	for (let i = 0; i < added.length; i++) {
		const line = String(added[i])
		if (line.indexOf("[无效]") === 0 || line.indexOf("[忽略]") === 0 || line.indexOf("[无效动作]") === 0) return "invalid"
	}
	if (botSig(g) === before) return "none"
	return "ok"
}

/* 待成交交易的对手方是 AI 时，按简单策略立即回应（单人局可交易，但 AI 不当散财童子）：
 * 白拿影响力 → 接受；需要送出 → 保留 2 个底线内才接受，否则拒绝并说明。 */
function botRespondDeal(g) {
	if (!g.deal || !g.bots || !g.bots.length) return false
	const cp = dealCounterpart(g)
	if (!cp || g.bots.indexOf(cp) < 0) return false
	const d = g.deal
	const botGives = d.from === cp
	if (!botGives) {
		// 白拿影响力：但从自己耗尽区取回，得有足够耗尽
		if (g.infl[cp].exh >= d.n) {
			log(g, `【谈判】${data.NATIONS[cp].zh}（AI）接受交易：从耗尽区取回 ${d.n} 个影响力`)
			applyAction(g, cp, "deal_accept", null, true)
		} else {
			log(g, `【谈判】${data.NATIONS[cp].zh}（AI）拒绝交易（耗尽区只有 ${g.infl[cp].exh} 个，不足 ${d.n}）`)
			applyAction(g, cp, "deal_decline", null, true)
		}
		return true
	}
	if (g.infl[cp].avail - d.n >= 2) {
		log(g, `【谈判】${data.NATIONS[cp].zh}（AI）接受交易：送出 ${d.n} 个影响力`)
		applyAction(g, cp, "deal_accept", null, true)
	} else {
		log(g, `【谈判】${data.NATIONS[cp].zh}（AI）拒绝交易（可用影响力需保留至少 2 个）`)
		applyAction(g, cp, "deal_decline", null, true)
	}
	return true
}

/* 连续推进 AI 直到轮到玩家（或终局）。返回执行步数。 */
/* 协议结束表决：AI 一律同意（v114 用户拍板"AI 就别卡真人了"）。
 * 历史口径（v112 起）：只在"AI 自己是当前唯一第一名"时同意 → 4 人局里人类几乎通不过，作废。
 * 现在 AI 无条件同意，封盘与否完全由真人决定；AI 仍不主动发起（见 pactStart）。
 * 1.1.0 门槛改为严格多数后口径不变：AI 仍一律同意，够票即由 pactVote 封盘。
 * 日志保留封盘时的最高分，便于复盘"在什么局面下结束的"。
 * 注意：这里只决定 AI 的表态，表决顺序/作废/封盘仍走 pactVote/pactClose，别在此处改 g.pact。 */
function botRespondPact(g) {
	if (!g.pact || !g.bots || !g.bots.length) return false
	// 1.1.1 同时表决：没有"当前表决人"，任何还没投票的 AI 都立刻表态（每次调用投一个）
	const who = (g.roles || []).filter(function (p) {
		return g.bots.indexOf(p) >= 0 && p !== g.pact.by && !pactVoteDone(g, p)
	})[0]
	if (!who) return false
	const rows = g.roles.map(function (p) { return { p: p, s: score_player(g, p).total } })
	rows.sort(function (a, b) { return b.s - a.s })
	log(g, `【协议结束】${data.NATIONS[who].zh}（AI）同意按当前 VP 结束` +
		`（当前最高 ${rows[0].s} 分：${data.NATIONS[rows[0].p].zh}）`)
	applyAction(g, who, "pact_yes", null, true)
	return true
}

/* 回退表决：AI 一律同意（与协议结束同口径 v114：AI 别卡真人）。
 * 注意：这里只决定 AI 的表态，表决顺序/作废/倒回仍走 rewindVote/rewindClose，别在此处改 g.rewind。 */
function botRespondRewind(g) {
	if (!g.rewind || !g.bots || !g.bots.length) return false
	const who = g.rewind.queue[g.rewind.i]
	if (!who || g.bots.indexOf(who) < 0) return false
	log(g, `【回退】${data.NATIONS[who].zh}（AI）同意回退到第 ${g.rewind.targetTurn} 回合（${data.NATIONS[g.rewind.targetOwner].zh} 行动）`)
	applyAction(g, who, "rewind_yes", null, true)
	return true
}

function botLoop(g) {
	if (!g || !g.bots || !g.bots.length) return 0
	let steps = 0, bad = 0
	while (g.state !== "game_over") {
		if (botRespondDeal(g)) { steps++; continue }
		if (botRespondPact(g)) { steps++; continue }
		if (botRespondRewind(g)) { steps++; continue }
		// 1.1.1：同时表决里 AI 已表态完毕、还在等真人——别再推演普通行动
		//（普通动作会被 applyAction 的表决闸门拒绝，只会空转刷满 4000 步）
		if (g.pact) break
		const actor = g.decider || g.turnOwner
		if (g.bots.indexOf(actor) < 0) break
		if (steps >= 4000) { log(g, "[AI] 推演步数达到上限，暂停自动行动"); break }
		const r = botStep(g, actor)
		steps++
		if (r === "ok") { bad = 0; continue }
		bad++
		if (bad >= 2) {
			log(g, `[AI] 在 ${g.state} 找不到可执行的动作，暂停自动行动（等待人工处理）`)
			break
		}
	}
	return steps
}

exports.bot_loop = botLoop
exports.bot_step = botStep
exports.bot_choose = botChoose
/* §20 测试口径 */
exports.solo20_state = function (g) {
	return g.solo20 ? { me: g.solo20.me, seat: g.solo20.seat, vp: g.solo20.vp, target: g.solo20.target, final: g.solo20.final || null } : null
}
exports.solo20_strengths = function (g) { return g.solo20 ? solo_strengths(g) : null }

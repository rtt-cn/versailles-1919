"use strict"
/* ============================================================================
 *  board.js —— 棋盘渲染层（原版地图 + 绝对定位棋子/卡牌）
 *  坐标来自 layout.js（VASSAL buildFile 分区），单位为 8500×5700 棋盘像素
 * ========================================================================== */
var Board = (function () {
	const S = 0.3                  // 渲染比例：8500×5700 → 2550×1710
	const BW = 8500, BH = 5700
	const SZ = {
		issue: [950, 550], event: [500, 700], strat: [700, 500],
		unrest: 132, keg: 128, disk: [176, 80], cube: 104, happy: 122,
	}
	const RATIO = { issue: 950 / 550, event: 500 / 700, strat: 700 / 500 }

	/* 结算区卡（v118 重排）：
	 * 旧版 24 个固定窄槽（230 宽、只露卡面 1/3），名字条贴卡底——下排卡压住上排卡的
	 * 名字条，整条结算带只剩一堆竖条和 VP★ 尾巴，读不出内容（用户 10-26：
	 * 「已结算议题整个放大一些，让议题区不那么空」）。
	 * v118：卡宽自适应（牌少放宽到 460、名字整条读得全；满 24 张时收回 230，容量不变）、
	 * 两排改成不重叠（名字不再被压）、卡面图仍是 691×400 全卡（展开态不变）。 */
	const SETTLED_H = 540        // 卡框高（v124：在 v108 满原画高 400 基础上竖向拉伸到 540，卡面图 cover 等比放大 1.35×，像素更大；顶部底 770<牌库 929，底部顶 4930 在盘内）
	const SETTLED_MINW = 230     // 卡宽下限（= 旧版固定槽宽；v124 起改回按槽宽定宽，此处保留备用）
	const SETTLED_MAXW = 460     // 卡宽上限（同上，保留备用）
	const SETTLED_IMGH = 550     // 卡面图高（= 原画 950×550；展开态 1:1 显示整卡，v126：从 400 放大到 550）

	/* 池计数框尺寸（drawPools 与速览按钮共用，v118） */
	const POOLW = 210, POOLH = 96

let root = null   // #map 真身（尺寸/事件绑定/点击委托都挂在它上面）
let cur = null    // 当前绘制目标层：draw* 一律 append 到这里（分层渲染 v102）
let view = null
let legal = null
/* 结算区卡条原地展开（仿 PoG stack focus）：
 * spreadId = 当前展开的议题 id；spreadBy = 触发方式（hover / click）；
 * autoSpread = 「卡牌自动展开」开关（开着则 hover 即展开，PoG 的 mouse_focus 同款）。
 * spreadEl / spreadBox 是 DOM 引用，render 重建后作废（按 id 重放，见 replaySpread）。 */
let spreadId = null
let spreadBy = null
let spreadEl = null
let spreadBox = null
let autoSpread = false
let spreadHook = null
let spreadables = []   // 本次渲染的结算区卡条 [{id, el, slot}]

	/* ---------- 坐标工具 ---------- */
	function px(v) { return (v * S).toFixed(1) + "px" }
	function setRect(el, r) {
		el.style.left = px(r[0]); el.style.top = px(r[1])
		el.style.width = px(r[2]); el.style.height = px(r[3])
	}
	function at(el, cx, cy, w, h) {
		el.style.left = px(cx - w / 2); el.style.top = px(cy - h / 2)
		el.style.width = px(w); el.style.height = px(h || w)
	}
	function mid(r) { return [r[0] + r[2] / 2, r[1] + r[3] / 2] }
	function el(tag, cls, parent) {
		const e = document.createElement(tag)
		if (cls) e.className = cls
		if (parent) parent.appendChild(e)
		return e
	}

	/* ---------- 卡图 ---------- */
	function cardSrc(kind, id) {
		// ?v= 缓存串统一由 data.cardImg 生成（跟随 window.APP_VERSION）
		return data.cardImg(kind, id)
	}
	function cardImg(kind, id) {
		const img = document.createElement("img")
		img.loading = "lazy"
		img.draggable = false
		// 卡面 950×550 解码不便宜；异步解码避免首次出现的新卡卡住主线程
		// （实测 4x 降速下单次 on_update 尖峰 326ms，疑似就是它）
		img.decoding = "async"
		img.src = cardSrc(kind, id)
		return img
	}

	/* ---------- 通用卡牌 ---------- */
	/* 信息条高度（棋盘单位）。issue：40 木块 + 上下 padding；event：只有卡名一行。
	 * v117：议题卡保持满幅不缩小，信息条直接放到卡正下方（卡与下一张卡之间的空隙里）。 */
	// 信息条高度（棋盘单位）。v118：议题卡纵向间距原生 75，议题条放大到 73（留 2 单位发丝间隙贴到下一张卡边缘）；
	// 事件卡下方无卡，放大到 44 与议题条观感协调。strat 不用条。
	const BARH = { issue: 75, event: 52, strat: 0 }
	/* v1.1.1：议题影响力从卡下信息条移到卡右侧的独立竖框（用户 11-04：条里 18px 木块太小）。
	 * 单位铁律：w/gap 是**棋盘单位**（at() 内部经 px() ×0.3）；fs 是 **CSS px**（条内元素不随棋盘缩放）。
	 * 等候室卡右缘 4342 → 火药桶槽 4955，可用 613，取 270 避开底图印刷；
	 * 桌面第 1 张右缘到第 2 张左缘只剩 195，取 180（间隙 7 单位）；第 2 张右侧到幸福度轨 4601 富余 419。
	 * fs 要留出两位数（如"14"）的宽度：桌面 180 单位=54px，木块 24 + 数字 21 + 间隙 ≈ 48px。 */
	const INFP = {
		wait: { w: 270, gap: 16, fs: 30 },
		table: { w: 172, gap: 10, fs: 21 },
	}
	const INF_NAT = ["UK", "FR", "US", "IT"]
	// r 为中心点 [cx,cy]；opts: {w,h,bar,arg,cls,kind,inf}
	function card(kind, id, c, opts) {
		opts = opts || {}
		const w0 = opts.w || SZ[kind][0], h = opts.h || SZ[kind][1]
		const bh = opts.bar ? (BARH[kind] || 0) : 0
		// 卡面满幅、不缩小（v117：用户要求议题卡保持原尺寸，信息条另放卡正下方的空隙）
		const w = Math.min(w0, h * RATIO[kind])
		const box = el("div", "bd-card " + kind + (opts.cls ? " " + opts.cls : ""), cur)
		at(box, c[0], c[1], w, h)
		box.appendChild(cardImg(kind, id))
		box.dataset.cx = c[0]; box.dataset.cy = c[1]
		box.dataset.kind = kind
		box.dataset.id = id
		if (bh) {
			// v117：信息条是卡片正下方的独立一条（同层兄弟节点，不在卡框内），
			// 卡框满幅、不压卡面；条紧贴卡底、落在"卡与下一张卡之间"的空隙
			// （等候室议题卡纵向间距 75 > 条高 46，条不越出、不压下一张卡）。
			// v1.1.1：条里不再放影响力木块（移到卡右侧的 .bd-inf 框），只剩卡名/VP/选项点。
			const bar = el("div", "bd-bar below " + kind, cur)
			at(bar, c[0], c[1] + h / 2 + bh / 2, w, bh)
			bar.innerHTML = barHtml(kind, id)
		}
		// v1.1.1：影响力框挂在卡右侧（卡外、同层），四国各一行
		if (kind === "issue" && opts.inf) drawInfPanel(id, c, w, h, opts.inf)
		return box
	}

	/* v1.1.1：议题影响力竖框。挂在卡右侧、与卡同高，四国固定 4 行（0 值行降透明度），
	 * 无人放置影响力时不画（否则五张卡旁边各挂一个空框太吵）。
	 * 数据来自 view.issues[id].inf；issueBarSig 已含 it.inf，影响力变化会重建 table/waiting 层。 */
	function drawInfPanel(id, c, w, h, preset) {
		const P = INFP[preset]
		if (!P) return
		const it = view.issues && view.issues[id]
		if (!it || !it.inf) return
		let sum = 0
		INF_NAT.forEach(function (p) { sum += (it.inf[p] || 0) })
		if (!sum) return
		const box = el("div", "bd-inf " + preset, cur)
		at(box, c[0] + w / 2 + P.gap + P.w / 2, c[1], P.w, h)
		box.style.fontSize = P.fs + "px"          // 唯一内联的 CSS px：其余尺寸都按 em 派生
		box.innerHTML = INF_NAT.map(function (p) {
			const n = it.inf[p] || 0
			return '<div class="bd-inf-row' + (n ? "" : " zero") + '">' +
				'<img src="art/cube_' + p.toLowerCase() + '.png" alt=""><b>' + n + "</b></div>"
		}).join("")
	}

function barHtml(kind, id) {
		if (kind === "issue") {
			const def = data.ISSUE_BY_ID[id]
			if (!def) return id
			// 名字单独包一层（可缩可省略号），VP 星保持完整——
			// 卡名在卡面上已经印着，挤不下时优先牺牲它（v94）
			// v1.1.1：影响力木块已移到卡右侧 .bd-inf，条里不再输出
			return '<span class="bar-t"><b>' + def.zh + "</b></span>" +
				'<b class="bar-vp">' + (id === data.GAME_END_ID ? 7 : def.vp) + "★</b>" + optDots(id)
		}
		if (kind === "event") {
			const d = data.EVENT_BY_ID[id]
			return d ? "<b>" + d.zh + "</b>" : id
		}
		const s = data.STRAT_BY_ID[id]
		return s ? "<b>" + s.zh + "</b>" : id
	}

/* 国家色（木块/圆点/战略卡边条共用）。
 * v1.1.1：旧的 infBadge（卡下条里的迷你木块串）已删除——影响力改由 drawInfPanel 画在卡右侧。 */
const NCOL = { UK: "#d94b3a", FR: "#4f8fd0", US: "#f0f0f0", IT: "#45b06a" }

	/* 已选选项的圆点提示 */
	function optDots(id) {
		const it = view.issues && view.issues[id]
		if (!it) return ""
		const def = data.ISSUE_BY_ID[id]
		if (!def) return ""
		let s = ""
		if (it.opt !== null && it.opt !== undefined) {
			s += '<span class="pickdot">选项' + (Number(it.opt) + 1) + "</span>"
		}
		if (it.strat && it.strat.length) {
			s += '<span class="tokdots">' + it.strat.map(function (t) {
				return '<i style="border-color:' + (t.n ? NCOL[t.n] : "#c9a227") + '">' + stratShort(t.t) + "</i>"
			}).join("") + "</span>"
		}
		return s
	}
	function stratShort(t) {
		const s = data.STRAT[t]
		return s ? s.zh.slice(0, 1) : "?"
	}

	/* v124：还原线上 v108 的「竖向窄条」——卡高 = 满原画高 400、宽 = 槽宽（~230），
	 * 把 691×400 横版原画按槽宽裁成左边一条 → 深色竖向窄条；卡少时自然是一排。 */
	function settledCard(id, slot, nat, idx) {
		const h = SETTLED_H
		const top = slot[1] > 4000 ? slot[1] + slot[3] - h : slot[1]
		const box = el("div", "bd-card settled nat-" + String(nat).toLowerCase(), cur)
		box.style.left = px(slot[0]); box.style.top = px(top)
		box.style.width = px(slot[2]); box.style.height = px(h)
		box.style.zIndex = String(20 + idx)
		// 记住原始矩形：展开会把 left/top/width/height 覆写成全卡尺寸，
		// 收起时必须还原，否则卡条留在展开后的尺寸和位置上（v85 修）
		box._origRect = { left: box.style.left, top: box.style.top, width: box.style.width, height: box.style.height }
		const img = cardImg("issue", id)
		// 卡面图填满卡框（100%），由 .bd-card.settled img 的 object-fit:cover +
		// object-position:left 裁成左侧一条；卡框高于原画（SETTLED_H>400）时也铺满整卡，
		// 不再在底部留白边、卡面图也不会被顶在卡框上半部（v124 修）
		img.style.width = "100%"; img.style.height = "100%"
		box.appendChild(img)
		const def = data.ISSUE_BY_ID[id]
		const lab = el("div", "bd-tag", box)
		// 宽条只有槽宽 ~230，长名字截断，完整名走悬浮/展开/🔍 清单
		lab.innerHTML = '<span class="t">' + (def ? def.zh : id) + '</span> <b>' +
			(id === data.GAME_END_ID ? 7 : (def ? def.vp : 0)) + "★</b>"
		box.dataset.kind = "issue"
		box.dataset.id = id
		box.dataset.arg = id
		return box
	}

	/* ---------- 棋子 ---------- */
	function token(src, cx, cy, w, h, cls) {
		const i = document.createElement("img")
		i.className = "bd-tok " + (cls || "")
		i.src = "art/" + src
		i.draggable = false
		at(i, cx, cy, w, h || w)
		cur.appendChild(i)
		return i
	}
	function disk(nation, cx, cy, cls) {
		return token("disk_" + nation.toLowerCase() + ".png", cx, cy, SZ.disk[0], SZ.disk[1], cls)
	}
	function cube(nation, cx, cy, cls) {
		return token("cube_" + nation.toLowerCase() + ".png", cx, cy, SZ.cube, SZ.cube, cls)
	}

	/* ---------- 分层渲染（v102） ----------
	 * 性能大头是整盘重建 DOM（~262 节点/58 图，4x 降速下 Board.render 22–33ms，
	 * 成本拆解证明 85% 是建 DOM+写内联样式，不是重排也不是底图重绘）。
	 * 改法：#map 下建 11 个层容器，每层一个「内容签名」——签名没变整层跳过。
	 * 常见操作（放置影响力/移动军队）只动 1–2 层，重建节点量从 262 降到 ~30。
	 *
	 * 层容器是无样式的空 div（static 定位、0×0）：绝对定位子元素相对 #map 定位、
	 * 不产生层叠上下文，所以「文档序=绘制序、z-index 参与全局层叠」的语义与
	 * 单 root 时代完全一致；点击委托挂在 #map 上，hit() 穿过层 div 不受影响。 */
	const LAYER_NAMES = ["cells", "happy", "demob", "decks", "deckbtns", "settled",
		"table", "waiting", "pools", "strategy", "overlay"]
	let layerEls = {}   // name -> div
	let layerSig = {}   // name -> 上次渲染的内容签名（null = 未建）
	function ensureLayers() {
		if (layerEls.cells) return
		LAYER_NAMES.forEach(function (name) {
			const d = document.createElement("div")
			d.className = "bd-layer"
			d.dataset.layer = name
			root.appendChild(d)
			layerEls[name] = d
			layerSig[name] = null
		})
	}
	function J(x) { return JSON.stringify(x) }
	/* 桌面/等候室卡条（barHtml→optDots）与卡右侧影响力框（drawInfPanel）依赖 view.issues 的这三样；
	 * 其余 issue 字段不影响绘制，不进签名 */
	function issueBarSig(ids) {
		return (ids || []).map(function (id) {
			const it = view.issues && view.issues[id]
			return it ? [it.inf || 0, it.opt === undefined ? null : it.opt, it.strat || 0] : 0
		})
	}
	function layerSigs(v) {
		const a = v.actions || {}
		const empty = {}
		// 区域轨道：格子/高亮/火药桶/动荡/起义旗/预告/军队
		const regionsProj = Object.keys(LAYOUT.region).map(function (rid) {
			const st = v.regions[rid]
			return st ? [rid, st.unrest, st.keg] : [rid]
		})
		// 起义预告镜像 rules 判定，依赖「每张已结算议题被谁控制」
		const settledCtrl = Object.keys(v.issues).sort().map(function (id) {
			const it = v.issues[id]
			return it.settled ? [id, it.ctrl || 0] : 0
		})
		// 二人局（含 solo2）美国不是座位、不在 v.roles 里，但 drawSettled/drawPools 会额外画它
		// （见下方 `if (view.scenario === "2p") list.push("US")`）。签名必须用同一个名单，
		// 否则美国侧结算条/池计数单独变化时签名不变 → 整层被跳过、棋盘少一张卡（v1.0.5 修）
		const seatList = v.roles.concat(v.scenario === "2p" ? ["US"] : [])
		return {
			// v1.0.6：加 v.active——legal.moveFrom 按 v.mil[v.active].dep 算"可移动来源"，
			// 两家已部署军队相同时签名不变 → 整层被跳过，移动来源蓝框停在上家那格。
			cells: J([regionsProj, v.uprising || 0, (v.twoRegions && v.twoRegions.regions) || 0,
				a.deploy || 0, a.move || 0, a.region || 0, v.active || 0,
				v.roles.map(function (p) { return (v.mil[p] && v.mil[p].dep) || 0 }), settledCtrl]),
			happy: J([v.happy, v.solo20 ? [v.solo20.me, v.solo20.vp, v.solo20.target, v.solo20.strengths] : 0]),
			demob: J(v.demob),
			decks: J([v.deckCount, v.eventDeckCount, v.discard, (v.discardAll || []).length, v.eventDiscardCount, v.roles.length]),
			deckbtns: "1",   // 静态（LAYOUT + openRefs 闭包），建一次就不再动
			settled: J([seatList, v.scenario,
				seatList.map(function (p) { return ((v.settled || empty)[p] || []).slice().sort() })]),
			table: J([v.table, v.eventTable, v.eventTableCube, v.settle && v.settle.issue, issueBarSig(v.table)]),
			waiting: J([v.waiting, v.eventWaiting, issueBarSig(v.waiting), issueBarSig(v.eventWaiting)]),
			pools: J([seatList, v.scenario, seatList.map(function (p) {
				const i = v.infl[p] || {}, m = v.mil[p]
				return [i.avail || 0, i.exh || 0, m ? [m.avail || 0, m.exh || 0] : 0]
			})]),
			strategy: J([v.roles, v.strategyPick, v.strategyPool]),
			// overlay（bd-focusbox）由 layoutSpread 按需增删，不参与签名重建
		}
	}
	const DRAWERS = {
		cells: drawRegions, happy: drawHappy, demob: drawDemob, decks: drawDecks,
		deckbtns: drawDeckButtons, settled: drawSettled, table: drawTable,
		waiting: drawWaiting, pools: drawPools, strategy: drawStrategy,
	}

	/* ---------- 初始化 ---------- */
	function init(container) {
		root = container
		root.id = "map"
		root.style.width = px(BW)
		root.style.height = px(BH)
		ensureLayers()
	}

	/* ---------- 渲染 ---------- */
	function render(v) {
		view = v
		if (!root) return
		collectLegal(v)
		ensureLayers()
		const sigs = layerSigs(v)
		let settledRebuilt = false
		for (let i = 0; i < LAYER_NAMES.length; i++) {
			const name = LAYER_NAMES[i]
			const sig = sigs[name]
			if (sig === undefined || sig === layerSig[name]) continue   // 签名没变：整层跳过
			cur = layerEls[name]
			cur.innerHTML = ""
			DRAWERS[name]()
			layerSig[name] = sig
			if (name === "settled") settledRebuilt = true
		}
		cur = null
		/* 结算区重建后 DOM 引用作废，按 spreadId 重放展开；focusbox 在 overlay 层，
		 * layoutSpread 会先摘旧的再画新的。settled 层没重建时展开态原样保留。 */
		if (settledRebuilt) {
			spreadEl = null
			// 展开的卡若已随重结算离开棋盘，replaySpread 走"清 id"分支不会碰 focusbox
			// ——旧时代它随整盘 innerHTML="" 一起消失，现在 overlay 层不重建，得显式摘
			if (spreadBox) { spreadBox.remove(); spreadBox = null }
			replaySpread()
		}
	}

	/* 合法目标格：move 参数为 rid|col（同区换格）或 src|rid|col（跨区调动）。
	 * 高亮用目标格；来源格单独标记，方便玩家看清"哪支兵要动"。 */
	function collectLegal(v) {
		legal = { deploy: {}, moveTo: {}, moveFrom: {}, region: {} }
		const a = v.actions || {}
		if (Array.isArray(a.deploy)) a.deploy.forEach(function (x) { legal.deploy[x] = 1 })
		if (Array.isArray(a.move)) a.move.forEach(function (x) {
			const p = String(x).split("|")
			const dest = p.length >= 3 ? p[1] + "|" + p[2] : p[0] + "|" + p[1]
			legal.moveTo[dest] = 1
			const src = p[0]
			const dep = v.mil && v.mil[v.active] ? v.mil[v.active].dep : null
			if (dep && dep[src]) legal.moveFrom[src + "|" + dep[src]] = 1
		})
		// two_regions 选区阶段：region 动作 → 该区域全部格子高亮可点
		if (Array.isArray(a.region)) a.region.forEach(function (rid) { legal.region[rid] = 1 })
	}

	/* 区域轨道 */
	function drawRegions() {
		const L = LAYOUT.region
		Object.keys(L).forEach(function (rid) {
			const reg = L[rid]
			const st = view.regions[rid]
			if (!st) return
			const rg = data.REGIONS.filter(function (x) { return x.id === rid })[0] || { zh: rid }
			const up = view.uprising && (view.uprising.region === rid || view.uprising.current === rid)
			reg.cells.forEach(function (r, i) {
				const col = i + 1
				const c = el("div", "bd-cell", cur)
				setRect(c, r)
				c.dataset.region = rid
				c.dataset.col = String(col)
				if (up) c.classList.add("uprising")
				const here = rid + "|" + col
				const picked = !!(view.twoRegions && view.twoRegions.regions && view.twoRegions.regions.indexOf(rid) >= 0)
				if (picked) {
					c.classList.add("picked")
				} else if (legal && (legal.deploy[here] || legal.moveTo[here] || legal.region[rid])) {
					// classList.add 一次只接受一个 token（"legal move" 会抛 DOMException，
					// 直接把整个 Board.render 打断 → 动作条空白、two_regions 卡死）
					if (legal.deploy[here]) c.classList.add("legal")
					else if (legal.moveTo[here]) c.classList.add("legal", "move")
					else if (col === 1) c.classList.add("legal", "pick")
					else c.classList.add("legal", "pick-dim")
				} else if (legal && legal.moveFrom[here]) {
					c.classList.add("move-src")
				}
				c.title = cellTip(rg.zh, col, st)
			})
			if (up) {
				const t = el("div", "bd-upflag", cur)
				at(t, reg.cells[0][0] - 110, reg.cells[0][1] + 120, 190, 74)
				t.textContent = "起义"
			}
			// 火药桶
			const kegRect = st.keg > 0 ? reg.cells[Math.min(7, st.keg - 1)] : reg.keg
			const kc = mid(kegRect)
			token("marker_keg.png", kc[0], kc[1], SZ.keg, SZ.keg, "marker")
			// 动荡
			const ur = reg.cells[Math.max(1, Math.min(8, st.unrest)) - 1]
			const uc = mid(ur)
			token("marker_unrest.png", uc[0], uc[1], SZ.unrest, SZ.unrest, "marker")
			// 起义预告：若此刻此区域发生起义，谁被追责、哪些已结算议题会被颠覆（实时镜像 rules 判定）
			// 1.1.2：动荡 1–2 列也画，改用降级样式 + 「若起义：…」文案（见 uprisingPreview）。
			const ann = uprisingPreview(rid)
			if (ann) {
				const lb = el("div", "bd-uppreview" + (ann.dim ? " dim" : ""), cur)
				// 宽度自适应：只钉左端 + 水平居中位移，让文字按内容撑开（v99 放大字号后
				// 原先写死的 220×16 会把它压扁，文字溢出容器、居中定位也跟着偏）
				lb.style.left = px(uc[0])
				lb.style.top = px(uc[1] + SZ.unrest * 0.8)
				lb.style.transform = "translateX(-50%)"
				lb.textContent = ann.t
			}
			// 军队
			// §13.3a：议题数并列最多时，由「该区域军队位置最靠左」的玩家决定受影响者；
			// rules.js 在进 uprising_choose_player 时把 chooser 写进 g.uprising。
			// 进窗口 → 亮环 +「决定」标签（选完 pick() 会删 chooser）；
			// 平时 → 淡金环（.bd-chring.prev）常驻标出"若此刻起义，这区的追责由谁拍板"，
			// 否则要等起义爆发才知道自己是当事人。起义进行中（up）不画淡环，那一行已经整排泛红了。
			const u = view.uprising
			const chooser = (u && u.chooser && u.region === rid && view.state === "uprising_choose_player") ? u.chooser : null
			const champ = (!chooser && !up && ann && ann.chooser) ? ann.chooser : null
			view.roles.forEach(function (p) {
				const col = view.mil[p] && view.mil[p].dep && view.mil[p].dep[rid]
				if (!col) return
				const rc = mid(reg.cells[col - 1])
				disk(p, rc[0], rc[1], "mil")
				if (chooser && chooser === p) {
					// 环用独立 div 画——给 .bd-tok（img）加 border/圆角会把圆片贴图裁掉
					const ring = el("div", "bd-chring", cur)
					at(ring, rc[0], rc[1], SZ.disk[0] + 20, SZ.disk[1] + 20)
					const tag = el("div", "bd-chtag", cur)
					// 抬到圆片上方留 8 单位空隙（旧 34 会让牌底贴住圆片、字被挤）
					at(tag, rc[0], rc[1] - SZ.disk[1] / 2 - 46, 160, 74)
					tag.textContent = "决定"
				} else if (champ === p) {
					// 1.1.4：平时也带字——光一个金圈容易被读成"选中/可动"，配上「决定」小牌才自解释
					const ring = el("div", "bd-chring prev", cur)
					at(ring, rc[0], rc[1], SZ.disk[0] + 16, SZ.disk[1] + 16)
					const tag = el("div", "bd-chtag prev", cur)
					at(tag, rc[0], rc[1] - SZ.disk[1] / 2 - 46, 160, 74)
					tag.textContent = "决定"
				}
			})
		})
	}

	/* 起义预告（镜像 rules 判定链，规则书 §13.4）：
	 * a. 受影响玩家 = 该区域"已结算且受控"议题最多者（并列 → 军队最靠前，无军队掷骰）
	 * b. 被颠覆议题 = 该玩家在该区域内**星值最高**的那一张（并列 → 由该玩家决定）
	 * 所以预告只标「谁 + 哪一张」——v109 之前把该玩家全部议题名列出来
	 * （"受起义 英国：斯麦那/安纳托利亚/…"），既糊住轨道也看不出真正会被颠覆的是哪个。
	 * 也刻意不画"如果我是别人"的更多分支：预告是给当前局面的镜子，不是复盘工具。
	 * 返回 { t: 文案, dim: true=动荡 1–2 列的降级样式 }，无可颠覆对象时返回 null。 */
	function uprisingPreview(rid) {
		// 1.1.2：动荡 1–2 列的阈值是 null（规则上不可能起义），但不再直接隐藏——
		// 那时"再结算一张议题就可能被推到 3 列"，等到 ≥3 列才提示等于事后通报。
		// 改画降级样式（暗红小字 +「若起义：…」），平时也能看到这张卡在这个区最可能被颠覆。
		const col = (view.regions && view.regions[rid] && view.regions[rid].unrest) || 0
		const dim = !data.TRACK.threshold[col - 1]
		const counts = {}
		const owned = {}   // p -> 该区域已结算且受控议题 [{id, vp}]
		view.roles.forEach(function (p) {
			owned[p] = []
			for (const id in view.issues) {
				const it = view.issues[id]
				if (!it.settled || it.ctrl !== p) continue
				const def = data.ISSUE_BY_ID[id]
				if (!def || def.region !== rid) continue
				owned[p].push({ id: id, vp: id === data.GAME_END_ID ? 7 : (def.vp || 0) })
			}
			counts[p] = owned[p].length
		})
		let max = 0
		view.roles.forEach(function (p) { max = Math.max(max, counts[p]) })
		// 该区域没有被控制的议题 → 起义没有可颠覆的目标，不画预告。
		// v99 放大字号后每个区域都挂一条"无被控制议题"会把区域轨道糊住，而且这句本身没信息量。
		if (max === 0) return null
		const tied = view.roles.filter(function (p) { return counts[p] === max })
		// 并列追责时先不猜（要靠军队位置/掷骰定），只说"并列 + 各自最高星那张"
		const parts = tied.map(function (p) {
			let best = null
			owned[p].forEach(function (o) { if (!best || o.vp > best.vp) best = o })
			const def = best && data.ISSUE_BY_ID[best.id]
			return nat(p) + "·" + (def ? def.zh : "?") + (best ? " " + best.vp + "★" : "")
		})
		// 1.1.3：并列追责时按 §13.3a 先算出「谁说了算」——并列者里军队最靠左的那个。
		// 平时就用淡金环套住那枚圆片（见 drawRegions），真进选择窗口再升级成亮环 +「决定」。
		// 无军队时规则上是并列者掷骰，没有决定者，chooser 保持 null。
		let chooser = null
		if (tied.length > 1) {
			let bestCol = 99
			tied.forEach(function (p) {
				const c = view.mil[p] && view.mil[p].dep && view.mil[p].dep[rid]
				if (c && c < bestCol) { bestCol = c; chooser = p }
			})
		}
		const head = dim ? "若起义" : "被颠覆议题"
		return { t: head + (tied.length > 1 ? "（并列择一）：" + parts.join("；") : "：" + parts[0]), dim: dim, chooser: chooser }
	}

	function cellTip(rzh, col, st) {
		const dep = data.TRACK.deploy[col]
		const th = data.TRACK.threshold[col - 1]
		let s = rzh + " · 第 " + col + " 列"
		if (th) s += "　起义阈值 " + th + "+"
		if (dep) {
			const parts = []
			if (dep.inf) parts.push("回收 " + dep.inf + " 影响力")
			if (dep.unhappy) parts.push("幸福度 −" + dep.unhappy)
			if (dep.dieMod) parts.push("骰点 ±1")
			if (dep.bid) parts.push("竞价强度 " + dep.bid)
			if (parts.length) s += "\n" + parts.join(" / ")
		}
		s += "\n当前动荡 " + st.unrest + "，火药桶 " + st.keg
		return s
	}

	/* 幸福度轨道 */
	function drawHappy() {
		const H = LAYOUT.happy
		for (let i = 25; i >= 0; i--) {
			const r = H[i]
			if (!r) continue
			setRect(el("div", "bd-cell hp", cur), r)
		}
	// 规则书 p.10：五国（英/法/美/意/日）各有一枚幸福度标记。
	// 3 人局意/日、2 人局意/日 都是"被追踪的非玩家势力"，标记照常放置
	// （规则书 p.10 与 2p Setup："The Happiness markers for Japan and Italy are placed as normal"）。
	// 唯一例外是 2 人局的美国——规则书明写不放置美国幸福度标记，
	// 后端 setup 已 delete game.happy.US，这里 view.happy.US 为 undefined 自然跳过。
	// 同格重合：按人数排开（2 人左右、3 人一行、4 人 2×2）并缩小，避免互相盖住"消失"。
	const byVal = {}
	;["UK", "FR", "US", "IT", "JP"].forEach(function (p) {
		if (view.happy[p] === undefined) return
		const val = Math.min(25, Math.max(0, view.happy[p]))
		;(byVal[val] = byVal[val] || []).push(p)
	})
	for (const val in byVal) {
		const group = byVal[val]
		const r = H[val]
		if (!r) continue
		const c = mid(r)
		const n = group.length
		// 同格多人：排成网格（每行最多 3 个），避免任意两人坐标完全重合被盖住
		// 间距必须 ≥ 标记边长，否则会互相压住（旧版 sx 只有 0.3×SZ，5 人时重叠 32% → 糊成一团）
		// 允许横向溢出 18% 换更大的标记：相邻格通常是空的
		const cols = n <= 2 ? n : (n <= 4 ? 2 : 3)
		const rows = Math.ceil(n / cols)
		const GAP = 1.14
		const boxW = r[2] * 1.18, boxH = r[3] * 1.05
		const size = Math.min(SZ.happy, Math.floor(Math.min(
			boxW / (cols + (cols - 1) * (GAP - 1)),
			boxH / (rows + (rows - 1) * (GAP - 1)))))
		const sx = size * GAP
		const sy = size * GAP
		const x0 = c[0] - (cols - 1) * sx / 2
		const y0 = c[1] - (rows - 1) * sy / 2
		group.forEach(function (p, i) {
			const px = x0 + (i % cols) * sx
			const py = y0 + Math.floor(i / cols) * sy
			const tk = happyToken(p, px, py, size)
			tk.title = data.NATIONS[p].zh + "　幸福度 " + val
			tk.style.zIndex = String(30 + i)
		})
	}
	// 官方单人局（§20）：幸福度轨道下方常显势力值汇总条——三方势力值 + 当前执掌 + 玩家 VP 进度。
	// 规则书把势力值标记/玩家 VP 标记摆在轨道上；电子版用一行汇总条代替（轨道上下都是印刷
	// 图表，悬浮标记会压住印刷内容，v103 实测裁剪底图后定在 y=4930 的空带）。
	if (view.solo20) {
		const so = view.solo20
		const strip = el("div", "bd-solo20", cur)
		strip.style.left = px(2950)
		strip.style.top = px(4905)
		strip.style.width = px(4650)
		strip.textContent = "§20 势力值　英 " + (so.strengths.UK || 0) + "　法 " + (so.strengths.FR || 0) +
			"　美 " + (so.strengths.US || 0) + "　｜　你执掌 " + data.NATIONS[so.me].zh +
			"　VP " + so.vp + "/" + so.target
	}
	}

	/* 幸福度标记：五国都有官方贴图（art/hap_xx.png，由原版素材 Marker Happiness *.png 缩放而来） */
	function happyToken(p, cx, cy, size) {
		return token("hap_" + p.toLowerCase() + ".png", cx, cy, size, size, "marker")
	}

	/* 拆兵轨道 */
	function drawDemob() {
		const D = LAYOUT.demob
		D.slots.forEach(function (s) { setRect(el("div", "bd-cell demob", cur), s.r) })
		if (D.one) setRect(el("div", "bd-cell demob one", cur), D.one)
		const ones = []
		view.demob.forEach(function (slot, i) {
			if (!slot.by) return
			if (slot.n === 1) { ones.push(slot.by); return }
			const s = D.slots[i]
			if (!s) { ones.push(slot.by); return }
			const c = mid(s.r)
			disk(slot.by, c[0], c[1], "demob")
		})
		if (D.one) {
			const c = mid(D.one)
			ones.forEach(function (p, i) {
				disk(p, c[0] - 150 + i * 100, c[1], "demob")
			})
		}
	}

	/* 牌堆与弃牌堆 */
	function drawDecks() {
		const D = LAYOUT.decks
		function pile(rect, back, n, label) {
			if (!rect) return
			const b = el("div", "bd-pile", cur)
			setRect(b, rect)
			b.style.backgroundImage = "url(art/" + back + ")"
			const nb = el("div", "bd-pilen", b)
			nb.textContent = n
			if (label) {
				const lb = el("div", "bd-pilelb", b)
				lb.textContent = label
			}
			return b
		}
		pile(D.issue, "back_issue.jpg", view.deckCount, "议题牌库")
		pile(D.event, "back_event.jpg", view.eventDeckCount, "事件牌库")
		// 战略卡牌堆：显示**本局没发出来**的张数。v1.0.6 改按实际计数（10 − 未选走 − 已选），
		// 与 refs.js / 下方提示行同口径——旧版按"人数+1"倒推，solo20 不发战略卡时会画出一个不存在的 6 张牌堆。
		const pickedN2 = Object.keys(view.strategyPick || {}).filter(function (p) { return view.strategyPick[p] }).length
		const undealt = Math.max(0, (data.STRATEGIES || []).length - (view.strategyPool || []).length - pickedN2)
		if (D.strategy && undealt) pile(D.strategy, "back_strat.jpg", undealt, "战略卡牌堆")
		// 议题弃牌堆：顶 3 张扇形堆叠（规则书允许查看/取顶 3 张，分别付 0/1/2 影响力）
		if (view.discard && view.discard.length) {
			const r = D.issueDiscard
			const n = Math.min(3, view.discard.length)
			// v109：卡面贴合槽框（旧版 86%，四周留一圈空、像"没对准边框"）。
			// 扇形靠「卡尺寸扣掉错位量」实现——顶牌贴框左上，其余往右下依次错开，
			// 底牌正好贴框右下缘，三张都不出框。
			const stepX = 10, stepY = 7
			const kMax = n - 1
			for (let i = n - 1; i >= 0; i--) {
				const k = kMax - i   // 0 = 顶牌，越大越靠右下
				const box = card("issue", view.discard[i], mid(r), {
					w: r[2] - kMax * stepX, h: r[3] - kMax * stepY,
					cls: i === 0 ? "" : "faded",
				})
				box.style.left = px(r[0] + k * stepX)
				box.style.top = px(r[1] + k * stepY)
				box.dataset.arg = "from_discard:" + i
			}
			const cnt = el("div", "bd-pilelb", cur)
			// v107：盒高 18→64 棋盘单位（≈19 CSSpx）——旧高度只够 5 CSSpx，
			// 而底条样式（见 play.css .bd-pilelb）在本版才真正生效（旧选择器
			// .bd-pile .bd-pilelb 是后代选择器，这个独立标签从来没套上过）
			// 底条压在槽框底部内侧（旧版挂在框外下方 0.12h 处，视觉上"牌和框分家"）
			at(cnt, mid(r)[0], r[1] + r[3] - 34, r[2], 64)
			// 张数已移到左上角徽章，底条只留名字和「显示顶 3」提示，不再重复 ×N
			cnt.textContent = "议题弃牌堆" + (view.discard.length > 3 ? "（显示顶 3）" : "")
			// v107：张数徽章与其他牌堆统一放左上角（用户 10-25 追问补上）——
			// 扇形是真实卡面，徽章只压住顶牌左上角约 12×20 CSSpx；
			// .bd-pilen 带 pointer-events:none，不挡「取顶牌」点击
			const nb = el("div", "bd-pilen", cur)
			nb.style.left = px(r[0] + 7)   // 7 棋盘单位 ≈ 2 CSSpx，与牌堆徽章内缩一致
			nb.style.top = px(r[1] + 7)
			// v1.0.5：view.discard 只公开顶 6 张（取牌判定用），徽章要报全量 →
			// 读 discardAll（参考面板 totBox 也用它），否则弃牌堆满 6 张后徽章恒显示 6
			nb.textContent = (view.discardAll || view.discard).length
		} else if (D.issueDiscard) {
			const b = el("div", "bd-slot", cur)
			setRect(b, D.issueDiscard)
			b.innerHTML = '<span class="sl">议题弃牌堆</span>'
		}
		// 事件弃牌堆：张数徽章与其他牌堆统一放左上角（v107 用户要求；
		// 旧版是居中 .n——右上角是速览 🔍 按钮，居中被 flex 布局推到中间，
		// 与另外三堆的左上角徽章不一致）
		if (D.eventDiscard && view.eventDiscardCount) {
			pile(D.eventDiscard, "back_event.jpg", view.eventDiscardCount || 0)
		}
	}

	/* 每个牌堆右上角的「速览」按钮：打开牌堆面板并只看这一类 */
	function drawDeckButtons() {
		const D = LAYOUT.decks
		const DEF = [
			["issue", "议题牌库"],
			["issueDiscard", "议题弃牌堆"],
			["event", "事件牌库"],
			["eventDiscard", "事件弃牌堆"],
			["strategy", "战略卡池"],
		]
		DEF.forEach(function (d) {
			const r = D[d[0]]
			if (!r) return
			const b = el("button", "bd-deckbtn", cur)
			b.type = "button"
			b.title = "速览：" + d[1]
			b.setAttribute("aria-label", "速览 " + d[1])
			b.innerHTML = "&#128269;"
			// v111：190→150（用户 10-26：「速览按钮偏大」；缩放 0.5–0.6 后屏幕上约 75–90px）
			const sz = 150
			// 用固定偏移量而非比例，保证按钮中心落在牌堆右上角外侧同一点——
			// 比例写法（sz*0.72 / sz*0.22）缩小尺寸后会顺带把按钮往牌堆里挪。
			b.style.left = px(r[0] + r[2] - 42 - sz / 2)
			b.style.top = px(r[1] + 53 - sz / 2)
			b.style.width = px(sz)
			b.style.height = px(sz)
			b.style.fontSize = px(sz * 0.46)
			b.onclick = function (ev) {
				ev.stopPropagation()
				if (typeof openRefs === "function") openRefs("deck", d[0])
			}
		})
	}

	/* 各国结算区 */
	/* v124：还原线上 v108 的「单行顺序填充」——一个槽位放一张、按地区排序顺序铺，
	 * 槽位用尽才换下一行；卡少时自然是一排竖向窄条（不再像 v120+ 强制拆两排）。 */
	function drawSettled() {
		const S2 = LAYOUT.settled
		spreadables = []   // 本层重建才清空（分层渲染 v102：层被跳过时旧 DOM/引用仍有效）
		// 二人局：美国是中立势力，也会控制议题，占用美国座位区（规则书 §19.2 "为美国划出一块区域"）
		const list = view.roles.slice()
		if (view.scenario === "2p") list.push("US")
		// 结算区按地区聚拢（同地区的卡挨在一起 → 一眼看出这个地区被谁吃下），
		// 只影响摆放顺序，不影响任何规则
		const RORD = {}
		;(data.REGIONS || []).forEach(function (r, i) { RORD[r.id] = i })
		RORD.League = 10; RORD.Reparations = 11; RORD.None = 12
		list.forEach(function (p) {
			const slots = S2[p] || []
			const ids = (view.settled[p] || []).slice().sort(function (a, b) {
				const A = data.ISSUE_BY_ID[a] || {}, B = data.ISSUE_BY_ID[b] || {}
				const ra = RORD[A.region] === undefined ? 99 : RORD[A.region]
				const rb = RORD[B.region] === undefined ? 99 : RORD[B.region]
				if (ra !== rb) return ra - rb
				if ((B.vp || 0) !== (A.vp || 0)) return (B.vp || 0) - (A.vp || 0)
				return a < b ? -1 : 1
			})
			ids.forEach(function (id, i) {
				if (i >= slots.length) return   // 槽位用尽则不再绘制（与 v108 一致）
				const s = slots[i]
				const top = s[1] > 4000 ? s[1] + s[3] - SETTLED_H : s[1]
				const box = settledCard(id, s, p, i)
				spreadables.push({ id: id, el: box, rect: { x: s[0], y: top, w: s[2], h: SETTLED_H } })
			})
			settledBtn(p, ids.length)
		})
	}

	/* 玩家已结算议题速览按钮：
	 * v98 起放在该玩家结算区左上角那个空位（两排错开半格空出来的凹槽）——
	 * v118 结算区要放大、凹槽让出来，按钮改放「本家影响力/军队池正上方」，
	 * 跟着本家的池子走更好认（点开参考面板只列这一家的已结算议题，
	 * refs.js settledNatHtml）。 */
	function settledBtn(p, n) {
		const pool = (LAYOUT.pools || {})[p]
		if (!pool || !pool.influence) return
		const c = poolBoxCenter(mid(pool.influence))
		const sz = 140
		const b = el("button", "bd-deckbtn bd-setbtn", cur)
		b.type = "button"
		b.title = (data.NATIONS[p] ? data.NATIONS[p].zh : p) + " · 已结算议题 " + n + " 张（速览）"
		b.setAttribute("aria-label", b.title)
		b.innerHTML = "&#128269;"
		// 池框顶边往上 10 逻辑单位（英/美的池框顶边贴着棋盘顶边，法/意的池框上面是空地）
		at(b, c[0], c[1] - POOLH / 2 - 10 - sz / 2, sz, sz)
		b.style.fontSize = px(sz * 0.46)
		b.onclick = function (ev) {
			ev.stopPropagation()
			if (typeof openRefs === "function") openRefs("deck", "settled:" + p)
		}
	}

	/* ---------- 结算区卡条原地展开（仿 PoG stack focus） ---------- */
	function findSpread() {
		if (!spreadId) return null
		for (let i = 0; i < spreadables.length; i++)
			if (spreadables[i].id === spreadId) return spreadables[i]
		return null
	}
	/* 展开：窄条 → 全尺寸卡面（原画 950×550，overflow:hidden 一解开即全卡可见；SETTLED_IMGH=550 与 RATIO.issue 分母一致 → 1:1 显示整卡，v126 放大），
	 * 下垫 PoG #focus 同款高亮框。落点 = 卡条中心，越界则贴边（UK 在顶边、FR 在底边，
	 * 居中恰好都在棋盘内；钳制只是兜底）。
	 * v118：卡条位置改成动态算出来的（宽度随牌数变），锚点改用实际矩形 rect。 */
	function layoutSpread() {
		if (spreadEl) { restoreRect(spreadEl); spreadEl.classList.remove("spread"); spreadEl = null }
		if (spreadBox) { spreadBox.remove(); spreadBox = null }
		const it = findSpread()
		if (!it) { spreadId = null; return }
		// 注意：局部变量不能叫 el——会遮蔽模块级 el() 建元素助手（v81 踩过：
		// el("div","bd-focusbox",root) 变 TypeError，被 DOM 监听器吞掉 → 有展开没高亮框还没 toast）
		const box = it.el
		const rc = it.rect || { x: 0, y: 0, w: SETTLED_MINW, h: SETTLED_H }
		spreadEl = box
		box.classList.add("spread")
		const w = SETTLED_IMGH * RATIO.issue, h = SETTLED_IMGH
		const ax = rc.x + rc.w / 2
		const ay = rc.y + rc.h / 2
		const x = Math.max(w / 2, Math.min(BW - w / 2, ax))
		const y = Math.max(h / 2, Math.min(BH - h / 2, ay))
		at(box, x, y, w, h)
		const PAD = 14
		// focusbox 落 overlay 层（最后一个子层，盖住所有内容层）；cur 只在 render 循环内非空，
		// 而 layoutSpread 多数时候由点击/hover 触发，此时 cur 为 null
		spreadBox = el("div", "bd-focusbox", layerEls.overlay || root)
		at(spreadBox, x, y, w + PAD * 2, h + PAD * 2)
	}
	/* 还原卡条原始矩形（窄条尺寸/位置）。展开时 at() 覆写了内联几何，
	 * 收起时必须还原，否则卡条卡在全卡尺寸上、位置也偏了。 */
	function restoreRect(box) {
		const r = box._origRect
		if (!r) return
		box.style.left = r.left
		box.style.top = r.top
		box.style.width = r.width
		box.style.height = r.height
	}
	function setSpread(id, by) {
		if (!id) return
		if (spreadId === id) { spreadBy = by || spreadBy; return }
		spreadId = id
		spreadBy = by || "click"
		layoutSpread()
		if (spreadHook) spreadHook(true, id, spreadBy)
	}
	function clearSpread() {
		if (spreadId === null && !spreadBox) return
		const was = spreadId
		spreadId = null
		spreadBy = null
		layoutSpread()
		if (spreadHook && was) spreadHook(false, was, null)
	}
	/* 状态更新（任何玩家的动作）后重放：卡还在就保持展开——hover 模式下鼠标没动，
	 * 不重放会"莫名收起"；点击展开的被自己的动作刷新掉也显得莫名其妙。 */
	function replaySpread() {
		if (spreadId && findSpread()) layoutSpread()
		else if (spreadId) { spreadId = null; spreadBy = null }
	}
	function setAutoSpread(v) {
		autoSpread = !!v
		if (!autoSpread && spreadBy === "hover") clearSpread()
	}

	/* 桌面 */
	function drawTable() {
		const T = LAYOUT.table
		view.table.forEach(function (id, i) {
			const r = T.issue[i]
			if (!r) return
			const box = card("issue", id, mid(r), { w: r[2] * 0.98, h: r[3] * 0.98, bar: true, inf: "table" })
			box.dataset.arg = id
			if (view.settle && view.settle.issue === id) box.classList.add("focus")
		})
	if (view.eventTable) {
		const r = T.event
		const c = mid(r)
		// 事件卡：区域尺寸已按 500:700 比例对齐底图 Conference 印刷槽位（实测 [1356,3994,290,406]）
		const w = r[2], h = r[3]
		const box = card("event", view.eventTable, c, { w: w, h: h, bar: true })
		box.dataset.arg = view.eventTable
		if (view.eventTableCube) {
			cube(view.eventTableCube, c[0] + w / 2 - 60, c[1] - h / 2 + 60, "oncard")
		}
	} else if (T.event) {
			const b = el("div", "bd-slot", cur)
			setRect(b, T.event)
			b.innerHTML = '<span class="sl">会议事件</span>'
		}
	}

	/* 等候室 */
	function drawWaiting() {
		const W = LAYOUT.waiting
		// §20.3：官方单人局等候室只用 2 个议题位——最上面的位印有 "not for solo"，从第二位起摆
		const off = view.solo20 ? 1 : 0
		view.waiting.forEach(function (id, i) {
			const r = W.issue[i + off]
			if (!r) return
			const box = card("issue", id, mid(r), { w: r[2] * 0.96, h: r[3] * 0.96, bar: true, inf: "wait" })
			box.dataset.arg = id
		})
		view.eventWaiting.forEach(function (id, i) {
			const r = W.event[i]
			if (!r) return
			const box = card("event", id, mid(r), { w: r[2] * 0.94, h: r[3] * 0.94, bar: true })
			box.dataset.arg = id
		})
	}

	/* 各国棋子池（两处都画，均带数量）：
	 * 地图四角印刷栏位 = 可用池；地图中央绿色 "Exhausted Influence & Military" 面板 = 已使用池。 */
	function drawPools() {
		const P = LAYOUT.pools
		const list = view.roles.slice()
		if (view.scenario === "2p") list.push("US")
		list.forEach(function (p) {
			const pool = P[p]
			if (!pool) return
			const inf = view.infl[p]
			const mil = view.mil[p]
			if (!inf) return
			if (!mil) { // 二人局的美国：只画影响力池
				poolBox(p, mid(pool.influence), inf.avail || 0, "cube", false, false, false)
				poolBox(p, mid(pool.influenceExh), inf.exh || 0, "cube", false, false, true)
				return
			}
			poolBox(p, mid(pool.influence), inf.avail || 0, "cube", false, false, false)
			poolBox(p, mid(pool.military), mil.avail || 0, "disk", false, false, false)
			poolBox(p, mid(pool.influenceExh), inf.exh || 0, "cube", false, false, true)
			poolBox(p, mid(pool.militaryExh), mil.exh || 0, "disk", false, false, true)
		})
	}
	/* 池计数框中心：drawPools 画框与速览按钮共用同一套钳制，按钮才跟池子对齐（v118） */
	function poolBoxCenter(c) {
		return [
			Math.max(POOLW / 2 + 6, Math.min(BW - POOLW / 2 - 6, c[0] + 14)),
			Math.max(POOLH / 2 + 6, Math.min(BH - POOLH / 2 - 6, c[1]))
		]
	}
	function poolBox(p, c, n, icon, unused, active, dim) {
		const W = POOLW, H = POOLH
		const cc = poolBoxCenter(c)
		const cx = cc[0], cy = cc[1]
		const box = el("div", "bd-pool" + (active ? " active" : "") + (dim ? " dim" : ""), cur)
		at(box, cx, cy, W, H)
		if (active) box.style.borderColor = NCOL[p] || "#c9a227"
		if (dim && !n) { box.style.opacity = ".55"; }
		if (icon === "cube") cube(p, cx - 58, cy, "poolcube" + (dim ? " dim" : ""))
		else disk(p, cx - 62, cy, "poolmil" + (dim ? " dim" : ""))
		const t = el("div", "bd-count" + (dim ? " dim" : ""), cur)
		// v107：字号 14→22。计数框右移（cx+36→52）——22px 两位数的左沿落在
		// cx+11，与旧 14px 时的 cx+10 基本重合：数字只往右长，不压军队木块
		// （disk 右缘在 cx+26）；盒宽 120→140 只是容器，文本居中不受影响。
		// 实测（cdp_v107 A5，scale 1）：军队池单位数间隙 +0.6px（旧版是 -0.9，
		// 即本来就略压木块）；军队每方共 3 支、池内水远单位数；影响力 15 起
		// 两位数走 cube 槽（右缘 cx-6），间隙 +5.3px。
		at(t, cx + 52, cy, 140, 92)
		t.textContent = n
	}

	/* 战略卡 */
	function drawStrategy() {
		const slots = LAYOUT.strategy || []
		const picked = view.strategyPick || {}
		const pool = (view.strategyPool || []).slice()
		// 已选：自下而上（ST1 在最下方）
		let si = slots.length - 1
		const order = ["UK", "FR", "US", "IT"].filter(function (p) { return view.roles.indexOf(p) >= 0 })
		order.forEach(function (p) {
			const id = picked[p]
			if (!id || si < 0) return
			const r = slots[si--]
			const c = mid(r)
			// 卡按 700×500 自然尺寸放入卡位
			const box = card("strat", id, c, { w: Math.min(r[2], SZ.strat[0]), h: Math.min(r[3], SZ.strat[1]) })
			box.classList.add("picked")
			const rib = el("div", "bd-rib", cur)
			rib.style.left = px(c[0] - r[2] / 2); rib.style.top = px(c[1] - r[3] / 2)
			rib.style.width = px(64); rib.style.height = px(r[3])
			rib.style.background = NCOL[p] || "#999"
			rib.textContent = data.NATIONS[p].zh.slice(0, 1)
			box.dataset.arg = id
		})
		// 未选：自上而下
		pool.forEach(function (id, i) {
			const r = slots[i]
			if (!r) return
			const box = card("strat", id, mid(r), { w: Math.min(r[2], SZ.strat[0]), h: Math.min(r[3], SZ.strat[1]), cls: "pool" })
			box.dataset.arg = id
		})
		// 战略卡提示（牌堆下方）：牌堆=本局没发出来的牌（留在盒中）；这里一并给
		// 已选 / 未选走，三个数加起来就是 10 张（v98 用户要求把未使用的也算进来）
		const cnt = el("div", "bd-stratcount", cur)
		// v107：字号 11→12，文本框加宽 40 单位、左移 40，防长文案右侧出界
		at(cnt, 8060, 660, 800, 24)
		let pickedN = 0
		for (const p in (view.strategyPick || {})) if (view.strategyPick[p]) pickedN++
		// v1.0.6：同 drawDecks——按实际未发张数算（旧版按人数倒推，solo20 显示 6 而实际 10 张全在盒中）
		const boxN = Math.max(0, (data.STRATEGIES || []).length - (view.strategyPool || []).length - pickedN)
		cnt.textContent = "战略卡：已选 " + pickedN + " · 未选走 " + pool.length + " · 盒中 " + boxN
	}

	/* ---------- 交互 ---------- */
	function hit(node) {
		let n = node
		while (n && n !== root) {
			if (n.dataset && (n.dataset.arg || n.dataset.region)) return n
			n = n.parentElement
		}
		return null
	}

	function bind(handler, onSpread) {
		spreadHook = onSpread || null
		// v1.0.6：平台 ensure_on_init 抛错后会重跑 on_init → bind 再调一次，同一 root 上叠两套
		// 点击委托。症状：点一格军队格跑两遍 on_board（第一遍部署成功、第二遍弹"区域第 N 列"）。
		// spreadHook 每次都要刷新（在 return 之前赋），委托只绑一次。
		if (root.__gesturesBound) return
		root.__gesturesBound = true
		root.addEventListener("click", function (ev) {
			const n = hit(ev.target)
			if (!n) return
			if (n.dataset.region) {
				// 点地图任意处收起展开态（PoG 点空白 blur_stack 同款）
				clearSpread()
				handler("cell", { region: n.dataset.region, col: Number(n.dataset.col) }, ev)
			} else if (n.dataset.arg) {
				if (n.classList.contains("settled")) {
					// 结算区卡条两段式（PoG on_click_piece 同款）：
					// 未展开 → 只展开不弹详情；已展开 → 收起（v85 修：原来收起后
					// 内联几何没还原，卡条仍留在全卡尺寸，看起来"收不回"）
					if (spreadId === n.dataset.id) { clearSpread(); return }
					else { setSpread(n.dataset.id, "click"); return }
				}
				clearSpread()
				handler("arg", { arg: n.dataset.arg, kind: n.dataset.kind, id: n.dataset.id }, ev)
			}
		})
		// 卡牌悬浮中文提示（仅对带 dataset.kind 的卡牌元素）
		root.addEventListener("mouseover", function (ev) {
			const n = hit(ev.target)
			if (n && n.dataset.arg && n.dataset.kind) showCardTip(n.dataset.kind, n.dataset.id, ev)
			else hideCardTip()
			// 「卡牌自动展开」开着：hover 结算区卡条即展开，移开即收起
			if (autoSpread) {
				if (n && n.classList.contains("settled")) setSpread(n.dataset.id, "hover")
				else if (spreadId) clearSpread()
			}
		})
		root.addEventListener("mouseleave", function () {
			if (autoSpread) clearSpread()
		})
		root.addEventListener("mousemove", function (ev) {
			if (tipEl && tipEl.style.display === "block") positionTip(ev)
		})
		root.addEventListener("mouseout", function (ev) {
			const n = hit(ev.target)
			if (n && n.dataset.arg && n.dataset.kind) hideCardTip()
		})
	}

	/* 悬浮提示 */
	let tipEl = null
	function ensureTip() {
		if (tipEl) return tipEl
		tipEl = el("div", "bd-tip", document.body)
		return tipEl
	}
	function positionTip(ev) {
		const pad = 14
		let x = ev.clientX + pad, y = ev.clientY + pad
		const w = tipEl.offsetWidth, h = tipEl.offsetHeight
		if (x + w > innerWidth - 4) x = ev.clientX - w - pad
		if (y + h > innerHeight - 4) y = ev.clientY - h - pad
		tipEl.style.left = Math.max(2, x) + "px"
		tipEl.style.top = Math.max(2, y) + "px"
	}
	function regZh(id) {
		const r = data.REGIONS.filter(function (x) { return x.id === id })[0]
		return r ? r.zh : id
	}
	function natShort(p) {
		const m = { UK: "英", FR: "法", US: "美", IT: "意" }
		return m[p] || p
	}
	function escT(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] }) }
	function cardTipHtml(kind, id) {
		if (kind === "issue") {
			const def = data.ISSUE_BY_ID[id]
			if (!def) return id
			let h = "<b>" + def.zh + "</b>　" + (id === data.GAME_END_ID ? 7 : def.vp) + "★"
			h += '<br><span class="sub">' + (def.name || "") + "</span>"
			if (def.region) h += '<br>区域：' + regZh(def.region)
			// 注意：it 必须在下面所有引用之前声明（v1.0.5 修 TDZ——
			// 原先 `const it` 写在 §20.2 单人局分支之后，solo20 悬停议题卡必抛
			// ReferenceError: Cannot access 'it' before initialization，提示框卡在上一张卡的内容上）
			const it = view.issues && view.issues[id]
			// §20.2：官方单人局——已结算显示三方议题价值，未结算显示 PIV（对该方最有利选项的价值）
			if (view.solo20) {
				if (it && it.settled) {
					h += '<br>议题价值：' + ["UK", "FR", "US"].map(function (p) {
						return natShort(p) + " " + data.SOLO20_issueValue(def, it.strat, p)
					}).join(" / ")
				} else {
					h += '<br>PIV：' + ["UK", "FR", "US"].map(function (p) {
						return natShort(p) + " " + data.SOLO20_piv(def, p)
					}).join(" / ")
				}
			}
			if (it && it.inf) {
				const parts = []
				;["UK", "FR", "US", "IT"].forEach(function (p) {
					const n = it.inf[p] || 0
					if (n) parts.push('<span style="color:' + (NCOL[p] || "#fff") + '">' + natShort(p) + n + "</span>")
				})
				if (parts.length) h += "<hr>影响力：" + parts.join(" ")
			}
			if (it && it.opt !== null && it.opt !== undefined) h += "<br>已选：选项 " + (Number(it.opt) + 1)
			if (it && it.strat && it.strat.length) {
				h += "<br>战略标记：" + it.strat.map(function (t) {
					return stratShort(t.t) + (t.n ? "(" + natShort(t.n) + ")" : "")
				}).join("、")
			}
			// 三个选项的效果预览（当前已选项加 ☑）
			if (def.options && def.options.length) {
				h += "<hr>" + def.options.map(function (o, i) {
					const on = it && it.opt !== null && it.opt !== undefined && Number(it.opt) === i
					const lab = typeof cnLabel === "function" ? cnLabel(o.label) : o.label
					const fx = (o.eff || []).map(function (e) { return data.effectText(e) }).join(" · ")
					return (on ? "☑ " : "") + (i + 1) + ". " + escT(lab) +
						(fx ? '　<span class="sub">' + escT(fx) + "</span>" : "")
				}).join("<br>")
			}
			if (def.noMilitary) h += '<br><span class="warn">禁止军事</span>'
			return h
		}
		if (kind === "event") {
			const d = data.EVENT_BY_ID[id]
			if (!d) return id
			let h = "<b>" + d.zh + "</b>" + (d.name ? '<span class="sub"> ' + escT(d.name) + "</span>" : "")
			if (d.crisis) {
			// v1.0.5：原写裸 CRISIS_ZH（全局不存在，typeof 守卫静默回落英文键名），
			// 实际表在 data.CRISIS_ZH（"起义检定"/"演说"…）
			const cz = (data.CRISIS_ZH && data.CRISIS_ZH[d.crisis.kind]) || d.crisis.kind || ""
			const ct = data.CRISIS_TEXT && data.CRISIS_TEXT[id]
			h += '<br><span class="sub">危机（' + escT(cz) + '）：</span>' +
				escT(ct || (typeof stepText === "function" ? stepText(d.crisis) : "") || "见卡面上半部分")
			}
			if (d.conf) {
				const tx = typeof stepsText === "function" ? (stepsText(d.conf.steps) || (data.stepsText ? data.stepsText(d.conf.steps) : "")) : (data.stepsText ? data.stepsText(d.conf.steps) : "")
				if (tx) h += "<br>会议事件" + (d.conf.opt ? "（可选）" : "（强制）") + "：" + escT(tx)
			}
			if (d.inf) h += '<br>可放 1 影响力控制'
			return h
		}
		const s = data.STRAT_BY_ID[id]
		if (!s) return id
		let h = "<b>" + s.zh + "</b><br><span class='sub'>" + escT(s.name || "") + "</span>"
		if (s.conds && s.conds.length && typeof condText === "function") {
			h += "<hr>" + s.conds.map(function (c) { return escT(condText(c)) }).join("<br>")
		}
		return h
	}
	function showCardTip(kind, id, ev) {
		const t = ensureTip()
		t.innerHTML = cardTipHtml(kind, id)
		t.style.display = "block"
		positionTip(ev)
	}
	function hideCardTip() { if (tipEl) tipEl.style.display = "none" }

	return { init: init, render: render, bind: bind, setAutoSpread: setAutoSpread, S: S, BW: BW, BH: BH, LAYOUT: LAYOUT }
})()

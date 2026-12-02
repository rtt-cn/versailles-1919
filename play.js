"use strict"
/* ============================================================================
 *  Versailles 1919 —— 对局页逻辑（棋盘版）
 *  渲染交给 board.js；本文件负责：卡牌详情、动作条、菜单、HUD、日志钩子
 * ========================================================================== */

/* 模组基准目录（在脚本加载时捕获一次）。
 * 旧写法用 location.pathname 反推目录，但线上页面 pathname 是 /ga/versailles-1919
 * （不带尾斜杠），slice 到最后一个 "/" 得到 "/ga/"，于是 rules-zh.html 变成
 * /ga/rules-zh.html → 404。改用脚本自身的 src 反推（脚本实际从
 * /ga/versailles-1919/play.js 加载），与 pathname 是否带尾斜杠无关。
 * 兜底仍保留 pathname 方案，供平台把脚本内联进 HTML 的极端情况使用。 */
const MOD_BASE = (function () {
	try {
		const s = document.currentScript
		if (s && s.src) {
			const i = s.src.lastIndexOf("/")
			if (i > 0) return s.src.slice(0, i + 1)
		}
	} catch (e) { }
	const p = location.pathname
	// 兜底：pathname 末尾是页面名（无扩展名）时，模组目录 = pathname + "/"
	if (/\/$/.test(p)) return p
	const last = p.slice(p.lastIndexOf("/") + 1)
	return last.indexOf(".") < 0 ? p + "/" : p.slice(0, p.lastIndexOf("/") + 1)
})()

const VN = {}
const VR = {}
/* 国家名/区域名映射：**直接从 data.js 派生**，不依赖 static_view 送达。
 * 踩坑记录（2026-10-23 线上实测）：RTT 真站的 players 消息不带 static_view
 * （PoG 不用它所以平台这个缺口无人发现），on_init 里 VN/VR 全是空的 →
 * 日志回合行只有 .turnbar/.turn 的 class（边框/默认蓝）却没有内联国家色、
 * 卡名链接也受连带影响。data.js 在 play.js 之前加载，加载时即可用。 */
Object.assign(VN, data.NATIONS)
data.REGIONS.forEach(function (r) { VR[r.id] = r })
let expanded = false
let settleOpen = false   // turn 阶段"③ 结算议题"的原位展开开关（状态切换时重置）
let lastRenderAt = 0     // 动作条上次渲染时间（陈旧点击防护）
let pactSentAt = 0       // 齿轮「提议结束游戏」上次发送时间（1.1.1：只防连点，不做状态锁）
/* 结算区卡条自动展开（仿 PoG「自动拆开堆叠」）：开 = hover 即展开，关 = 点击展开 */
const LS_SPREAD = "versailles1919/cardSpread"
let cardSpread = false
let cardSpreadLi = null
function toggleCardSpread() {
	cardSpread = !cardSpread
	try { window.localStorage.setItem(LS_SPREAD, cardSpread ? "1" : "0") } catch (e) { }
	updateCardSpreadUi()
	if (window.Board && Board.setAutoSpread) Board.setAutoSpread(cardSpread)
}
/* 菜单开关项状态（PoG check_menu 同款：切 checked/unchecked class，✓ 由 CSS ::before 画，
 * 未选中时透明占位——文字固定不变，避免改 textContent 触发菜单宽度跳动） */
function updateCardSpreadUi() {
	if (cardSpreadLi) cardSpreadLi.className = "menu_item " + (cardSpread ? "checked" : "unchecked")
}
/* 陈旧点击防护：顶栏重渲染后 350ms 内的点击忽略（手机等触屏上，等待期间的那一下
 * 会在新按钮出现时误触发——曾出现"自动跳转回收影响力/二次部署"） */
function guarded(fn) {
	if (Date.now() - lastRenderAt < 350) return
	fn()
}

function on_init(scenario, options, static_view) {
	// VN/VR 已在加载时从 data.js 派生；static_view 若到达就再合并一次（幂等，防将来数据分叉）
	if (static_view && static_view.nations) {
		Object.assign(VN, static_view.nations)
		if (static_view.regions) static_view.regions.forEach(function (r) { VR[r.id] = r })
	}
	const map = document.getElementById("map")
	if (map) {
		if (window.Board && Board.init) Board.init(map)
		// 第二个参数：结算区卡条展开钩子——点击展开时给个 toast 提示两段式交互
		Board.bind(on_board, function (on, id, by) {
			if (on && by === "click") toast("已展开卡面：再次点击收起，点空白处收起；完整清单见「牌堆·弃牌堆」")
		})
	}
	try {
		// 齿轮菜单只放文档链接（PoG cog 同款：规则/辅助卡/牌表）；设置与查询项收进「参考」菜单
		// 带版本串防止浏览器缓存旧版规则书：每次改规则书同步改这里（PDF 是官方原版，不用改）
		addDocLink("rules", "规则书（中文）", modBase() + "rules-zh.html?d=" + (window.APP_VERSION || "1.0.0"))
		addDocLink("rulespdf", "官方规则书 PDF（原版）", modBase() + "rules-zh.pdf")
		// 协议结束（房规）的入口：齿轮菜单末尾常驻一项，非本人回合时置灰
		ensurePactItem()
		// 回退（房规）的入口：齿轮菜单常驻一项，非本人回合时置灰
		ensureRewindItem()
		// 结算区卡条「自动展开」（PoG stack_menu 的「自动拆开堆叠」同款，开关项在参考菜单末尾）：
		// 开着 = hover 即展开；关着 = 点击展开（手机只有点击）。默认关，与 PoG 一致。
		try { cardSpread = window.localStorage.getItem(LS_SPREAD) === "1" } catch (e) { }
		if (window.Board && Board.setAutoSpread) Board.setAutoSpread(cardSpread)
		// 参考类入口收进齿轮旁独立的「参考」整合按钮（仿 PoG：齿轮旁边再并排一个 details 下拉）
		buildRefMenu()
		// 齿轮菜单紧贴顶栏下沿：顶栏高度是动态的（动作条常为两行，实测 80px），
		// 写死 top 会让菜单盖住顶栏下半部分（看起来像"菜单显示不全"）
		// 顶栏「胜利点」按钮（齿轮右侧）：与菜单里的同名项共用 toggleVpPanel
		const vpb = document.getElementById("vpBtn")
		if (vpb && !vpb.__bound) { vpb.__bound = true; vpb.onclick = function () { toggleVpPanel() } }
		placeToolbarMenu()
		// v1.0.6：平台 ensure_on_init 在抛错后会重跑 on_init，这几处监听没有守门会绑两套
		// （症状：点一格军队格发出两次动作，第二次落到"区域第 N 列"的提示上）。
		// 菜单节点会被平台重建，所以 toggle 按节点自身标记、窗口级监听按全局标记。
		const tb = document.querySelector("#toolbar details")
		if (tb && !tb.__vsToggleBound) { tb.__vsToggleBound = true; tb.addEventListener("toggle", placeToolbarMenu) }
		if (!window.__vsInitListeners) {
			window.__vsInitListeners = true
			const hd = document.querySelector("header")
			if (window.ResizeObserver && hd) new ResizeObserver(function () { invalidateHeaderGeom(); placeToolbarMenu() }).observe(hd)
			window.addEventListener("resize", function () { invalidateHeaderGeom(); placeToolbarMenu() })
		}
		bindLogCards()
	} catch (e) {
		// 不再静默：菜单构建失败要在控制台看得见（线上曾整块被 catch 吞掉，只剩"没有菜单项"）
		console.error("[versailles1919] on_init 菜单构建失败：", e && (e.stack || e))
	}
	buildNav()
	// 窄屏：初始视图直接落到桌面区（整盘在手机上只有 15%，看不清）
	if (innerWidth <= 900) {
		setTimeout(function () {
			const t = NAV_TARGETS.table
		jumpTo(t.x, t.y)
	}, 450)
	// 移动端「轮到我没按钮，退出重进才有」修复（S16）：
	// 手机切后台时回合推送可能在后台渲染、或浏览器冻结了旧 DOM 快照；
	// 切回前台 / 重新获得焦点时再跑一次 on_update，等价于用户手动「退出重进」的重新渲染，
	// 把平台已在后台推到全局 view 的最新状态重绘出来（含「放置影响力」等回合动作按钮）。
	const reRenderOnVisible = function () {
		if (document.visibilityState === "visible" && typeof on_update === "function") on_update()
	}
	// v1.0.5：绑定守卫——平台 on_init 若在中途抛错会被重跑，重复绑定会让一次切前台
	// 触发多次 on_update（动作条反复重建，350ms 内的真实点击被 guarded 吞掉）
	if (!window.__visBound) {
		window.__visBound = true
		document.addEventListener("visibilitychange", reRenderOnVisible)
		window.addEventListener("focus", reRenderOnVisible)
	}
}
}

/* 齿轮菜单定位：紧贴顶栏下沿，并按剩余视口高给菜单封顶（顶栏高度动态——动作条常为两行）。
 * 对 #toolbar 里所有 details 生效（齿轮 + 参考按钮都用同一套定位）。
 * 性能（v108，10-24 体检项 4）：原来每次 on_update 都读一次 header 几何，而前面几步
 * （Board.render / renderActions / layoutHeader）刚写过 DOM，这次读会强制同步布局——
 * 实测 placeToolbarMenu 是 on_update 最大头（50 步 sum 468ms、p50 5.9、max 79）。
 * 改法两层：
 *  ① 顶栏下沿缓存（hdrBottom）：只在 resize / header 尺寸变化 / layoutHeader 真改了行数时作废，
 *     其余时候复用，彻底跳过这次的强制布局；
 *  ② 每个菜单记住自己已被设过的 top/maxH（dataset.menuGeom），值没变就不写 style——不写样式，
 *     后面的 styleLogLines / applySeatColor 也不会被连带重启布局。标记放在元素上而不是全局变量里：
 *     万一平台重建了 menu 节点（新节点没有 style），下一轮自然会重新写一次。 */
let hdrBottom = -1
function invalidateHeaderGeom() { hdrBottom = -1 }
function placeToolbarMenu() {
	const hd = document.querySelector("header")
	if (!hd) return
	// 缓存失效时才付出一次强制布局（正常回合内一次都不付）
	if (hdrBottom < 0) hdrBottom = Math.round(hd.getBoundingClientRect().bottom)
	const top = hdrBottom + 2
	const maxH = Math.max(120, innerHeight - top - 8)
	const key = top + "|" + maxH
	document.querySelectorAll("#toolbar details menu").forEach(function (menu) {
		if (menu.dataset.menuGeom === key) return
		menu.dataset.menuGeom = key
		menu.style.top = top + "px"
		menu.style.maxHeight = maxH + "px"
	})
}

/* 「参考」整合按钮（#refs_menu）：仿 PoG 在齿轮旁再并排一个 details 下拉，
 * 收纳查询类入口（速查 / 参考卡 / 统计 / 牌堆构成）与显示设置（卡牌自动展开）。
 * 齿轮菜单只留规则书链接（PoG cog 同款），开关项带 checked/unchecked 勾选态（PoG stack_menu 同款）。
 * 平台的菜单互斥与点外关闭只在 client.js 加载时对既有 details 绑定，
 * 动态插入的节点要自己补绑（close_toolbar_menus 是平台全局函数）。 */
function buildRefMenu() {
	const gear = document.querySelector("#toolbar details")
	if (!gear || document.getElementById("refs_menu")) return
	const d = document.createElement("details")
	d.id = "refs_menu"
	// 本菜单只放「查阅类 + 显示设置」内容。胜利点明细不在这里：它是实时比分（高频、
	// 每次结算后都想看），已由顶栏的 ★胜利点 图标按钮承担（v68 起保留）——两处入口重复，只留一个。
	d.innerHTML = '<summary title="参考与查询"><img src="art/icons/cards.svg" alt="参考"></summary>' +
		"<menu>" +
		'<li id="rm_act">回合行动速查</li>' +
		'<li id="rm_ref">官方参考卡</li>' +
		'<li id="rm_stat">议题卡统计</li>' +
		'<li class="separator"></li>' +
		'<li id="rm_deck">牌堆·弃牌堆</li>' +
		'<li class="separator"></li>' +
		'<li id="rm_spread">卡牌自动展开</li>' +
		"</menu>"
	// 位置对齐 PoG 实测顺序：齿轮 → 平台图标按钮（日志/放大/聊天，client.js 加载时插在齿轮后）
	// → 模组自己的菜单 → 模组自己的图标按钮（★胜利点）在最后（PoG piece_button 同款位）
	const tb = document.getElementById("toolbar")
	const vpb = document.getElementById("vpBtn")
	if (tb) tb.insertBefore(d, vpb)          // vpb 为 null 时等于 append 到末尾
	else gear.after(d)
	if (typeof close_toolbar_menus === "function") {
		d.onclick = function () { close_toolbar_menus(d) }
		d.querySelector("menu").onclick = function () { close_toolbar_menus(null) }
	}
	d.querySelector("#rm_act").onclick = function () { openRefs("help", "", "act") }
	d.querySelector("#rm_ref").onclick = function () { openRefs("refs") }
	d.querySelector("#rm_stat").onclick = function () { openRefs("help", "", "stat") }
	d.querySelector("#rm_deck").onclick = function () { openRefs("deck") }
	cardSpreadLi = d.querySelector("#rm_spread")
	cardSpreadLi.onclick = function () { toggleCardSpread() }
	updateCardSpreadUi()
	d.addEventListener("toggle", placeToolbarMenu)
}

/* ---------- 快速跳转导航 ---------- */
const NAV_TARGETS = {
	table: { x: 2800, y: 4500, z: 1.35, label: "桌面" },
	tracks: { x: 6300, y: 2000, z: 1.5, label: "轨道" },
	demob: { x: 5600, y: 3400, z: 1.4, label: "复员" },
	happy: { x: 6166, y: 4711, z: 1.2, label: "幸福度" },
	strat: { x: 8120, y: 2500, z: 1.2, label: "战略卡" },
	decks: { x: 2200, y: 2000, z: 1.1, label: "牌堆" },
}
const SETTLED_CENTER = { UK: [1800, 415], FR: [1800, 5465], US: [5700, 415], IT: [5700, 5465] }
function mySeat() {
	const p = window.player
	return (p && view && view.roles && view.roles.indexOf(p) >= 0) ? p : null
}
/* 跳转到棋盘坐标（bx,by）。平台路径用滚动居中（平台所有平移都从 scroll 重新锚定，
 * 不碰它的 transform）；本地预览路径直接设 transform。 */
function jumpTo(bx, by, z) {
	const main = document.querySelector("main")
	if (!main) return
	const S = 0.3
	const wrap = document.getElementById("pan_zoom_wrap")
	if (wrap && innerWidth > 900) {
		// 桌面平台路径：滚动容器（scrollLeft 赋值即生效）
		const inner = document.getElementById("pan_zoom_main")
		const s1 = Number((inner && inner.dataset.scale) || 1)
		const mw = document.getElementById("mapwrap")
		const s2 = mw ? Number(mw.dataset.scale || 1) : 1
		const k = S * s1 * s2
		main.scrollLeft = Math.max(0, bx * k - main.clientWidth / 2)
		main.scrollTop = Math.max(0, by * k - main.clientHeight / 2)
		return
	}
	// 手机平台 / dev 预览：变换 #map + 原生滚动定位（v102 重写）
	// 旧法 translate+scale 的结构性毛病：平台 update_map_fit() 已按适配比例把 #mapwrap
	// 定成 390×262（手机默认 fit="width"），我们再覆写 #map 的 transform 后 mapwrap
	// 尺寸不跟随——绘制盒（2550×0.7=1785 宽）与布局盒（390）脱节，main 的可滚动范围
	// 和画面对不上，棋盘底部滚不到、下方留大片空。而平台的平移本来就是原生 scroll
	// 驱动（anchor_transform 每次触摸从 scrollLeft/Top 重新锚定），所以正确姿势：
	// #map 只留 scale、#mapwrap 撑到实际绘制尺寸、目标居中交给原生滚动。
	const map = document.getElementById("map")
	if (!map) return
	// 手机端：允许各目标自带 z（NAV_TARGETS 1.1~1.5 / 区域定位 0.95 等），下限 0.7 保证格子可点
	const zz = innerWidth <= 900 ? Math.max(0.7, (typeof z === "number" && z > 0) ? z : 0.7) : (z || Number(map.dataset.z || (window.__previewZoom || 1)))
	const MW = (window.Board ? Board.BW * S : 2550)   // #map 布局尺寸（8500×0.3）
	const MH = (window.Board ? Board.BH * S : 1710)
	map.style.transformOrigin = "0 0"
	map.style.transform = "scale(" + zz + ")"
	map.dataset.z = String(zz)
	window.__userZoomed = true
	const mw = document.getElementById("mapwrap")
	if (mw) {
		// 布局盒 = 绘制盒：main 的滚动范围与画面 1:1，四个方向都滚得到。
		// 平台对 fit="width"/"both" 有 #mapwrap{max-width:100%}——它自己的适配宽度
		// 永远 ≤ 视口所以从没生效过，我们的 1785px 会被它钳回 390。退出 fit 模式
		// （data-fit="none"，与平台 pinch 时 disable_map_fit 同款）并显式放开。
		mw.dataset.fit = "none"
		mw.style.maxWidth = "none"
		mw.style.width = Math.round(MW * zz) + "px"
		mw.style.height = Math.round(MH * zz) + "px"
	}
	// 目标居中（Math.max 钳制：目标贴近地图边缘时贴边停，不让出空白）。
	// 平台在手机端会把缩放施加到内层 e_inner（pinch / 整盘初始 fit），再按该比例把 e_outer
	// 宽度收紧成 e_inner.clientWidth*scale（见 client.js update_transform）——也就是滚动范围也被
	// 外层比例收了一遍。所以居中公式必须乘上外层比例 outerScale，否则“目标视觉位置”与“滚动范围”
	// 错位 → 落点偏移、只露目标一角。（#map 的 zz 只是其中一层缩放）
	const eInner = mw ? mw.parentElement : null
	let outerScale = 1
	if (eInner && eInner.style.transform) {
		const __m = /scale\(([\d.]+)\)/.exec(eInner.style.transform)
		if (__m) outerScale = Math.max(0.01, parseFloat(__m[1]))
	}
	const __k = S * zz * outerScale
	main.scrollLeft = Math.max(0, bx * __k - main.clientWidth / 2)
	main.scrollTop = Math.max(0, by * __k - main.clientHeight / 2)
	// 防御平台 update_map_fit 在跳转后把 data-fit 复位导致定位漂移：下一帧再断言一次
	requestAnimationFrame(function () {
		if (mw) {
			mw.dataset.fit = "none"; mw.style.maxWidth = "none"
			mw.style.width = Math.round(MW * zz) + "px"; mw.style.height = Math.round(MH * zz) + "px"
		}
		map.style.transformOrigin = "0 0"; map.style.transform = "scale(" + zz + ")"
		const __e2 = mw ? mw.parentElement : null
		let __os2 = 1
		if (__e2 && __e2.style.transform) {
			const __m2 = /scale\(([\d.]+)\)/.exec(__e2.style.transform)
			if (__m2) __os2 = Math.max(0.01, parseFloat(__m2[1]))
		}
		const __k2 = S * zz * __os2
		if (main) {
			main.scrollLeft = Math.max(0, bx * __k2 - main.clientWidth / 2)
			main.scrollTop = Math.max(0, by * __k2 - main.clientHeight / 2)
		}
	})
}
function buildNav() {
	if (document.getElementById("boardnav")) return
	const nav = document.createElement("div")
	nav.id = "boardnav"
	const items = []
	Object.keys(NAV_TARGETS).forEach(function (k) {
		const t = NAV_TARGETS[k]
		items.push('<button data-jump="' + k + '" title="跳到' + t.label + '">' + t.label + "</button>")
	})
	items.push('<button data-jump="mine" title="跳到本国结算区">本国</button>')
	items.push('<button data-jump="log" title="打开对局日志">日志</button>')
	nav.innerHTML = items.join("")
	document.body.appendChild(nav)
	nav.addEventListener("click", function (ev) {
		const b = ev.target.closest("button")
		if (!b) return
		const k = b.dataset.jump
		if (k === "mine") {
			const p = mySeat()
			const c = p && SETTLED_CENTER[p]
			if (!c) { toast("观察者视角：请点左侧国名切换座位"); return }
			jumpTo(c[0], c[1])
			return
		}
		if (k === "log") { toggleLogOverlay(); return }
		const t = NAV_TARGETS[k]
		if (t) jumpTo(t.x, t.y, t.z)
	})
}

function closeLogOverlay() {
	const ov = document.getElementById("log_overlay")
	if (ov) ov.style.display = "none"
}
function toggleLogOverlay() {
	const ov = document.getElementById("log_overlay")
	if (ov && ov.style.display === "block") { ov.style.display = "none"; return }
	openLogOverlay()
}
function openLogOverlay() {
	let ov = document.getElementById("log_overlay")
	if (!ov) {
		ov = document.createElement("div"); ov.id = "log_overlay"; ov.className = "log-overlay"
		ov.innerHTML = '<div class="lo-head">对局日志<button class="lo-x" title="关闭">✕</button></div><div class="lo-body"></div>'
		document.body.appendChild(ov)
		ov.querySelector(".lo-x").onclick = function (e) { e.stopPropagation(); closeLogOverlay() }
		ov.querySelector(".lo-head").onclick = function (e) { if (!e.target.classList.contains("lo-x")) closeLogOverlay() }
		document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeLogOverlay() })
	}
	const body = ov.querySelector(".lo-body")
	const buf = window.__logBuf || []
	body.innerHTML = buf.map(function (t) {
		let cls = "logline"
		if (t.indexOf("**") === 0) cls += " hl"
		else if (t.indexOf("=====") === 0) cls += " end"
		else if (t.indexOf("第") === 0) cls += " turnbar"
		else if (t.indexOf("——") === 0) cls += " turn"
		return '<div class="' + cls + '">' + escx(t) + "</div>"
	}).join("")
	body.scrollTop = body.scrollHeight
	ov.style.display = "block"
}

/* ---------- 工具 ---------- */
function nat(p) { return (VN[p] && VN[p].zh) || p }
function escx(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] }) }
function issueDef(id) { return (window.data && data.ISSUE_BY_ID && data.ISSUE_BY_ID[id]) || null }
function eventDef(id) { return (window.data && data.EVENT_BY_ID && data.EVENT_BY_ID[id]) || null }
function stratDef(id) { return (window.data && data.STRAT_BY_ID && data.STRAT_BY_ID[id]) || null }
function regionName(id) { return (VR[id] && VR[id].zh) || id }
function issueName(id) { const d = issueDef(id); return d ? d.zh : id }
function eventName(id) { const d = eventDef(id); return d ? d.zh : id }
function cnLabel(label) { const m = String(label).match(/[\u4e00-\u9fa5][\s\S]*$/); return m ? m[0] : label }
function stratToken(t) { return (data.STRAT[t] && data.STRAT[t].zh) || t }

function is_action(name, arg) {
	if (!view || !view.actions) return false
	const v = view.actions[name]
	if (v === undefined) return false
	if (arg === undefined) return true
	if (v === 1) return true
	if (Array.isArray(v)) return v.indexOf(arg) >= 0
	return String(v) === String(arg)
}
/* 点击区域轨道某一格时，找出对应的 move 参数。
 * 参数格式：rid|col（同区换格）或 src|rid|col（跨区调动）；同格可能有多个来源，
 * 优先同区换格（玩家最常做的操作），否则取第一个。 */
function matchMove(rid, col) {
	if (!view || !view.actions || !Array.isArray(view.actions.move)) return null
	const hit = []
	view.actions.move.forEach(function (x) {
		const p = String(x).split("|")
		if (p.length >= 3) {
			if (p[1] === rid && String(p[2]) === String(col)) hit.push({ src: p[0], arg: x })
		} else if (p[0] === rid && String(p[1]) === String(col)) {
			hit.push({ src: rid, arg: x })
		}
	})
	if (!hit.length) return null
	const same = hit.filter(function (h) { return h.src === rid })
	return (same[0] || hit[0]).arg
}

function matchingActions(id) {
	if (!view || !view.actions) return []
	const out = []
	Object.keys(view.actions).forEach(function (n) {
		const v = view.actions[n]
		if (v === id || (Array.isArray(v) && v.indexOf(id) >= 0)) out.push(n)
	})
	return out
}

function whoText(p) {
	if (p === "self") return "执行者"
	if (p === "each") return "每位玩家"
	if (p === "lowest") return "幸福度最低者"
	if (p === "chosen") return "所选玩家"
	if (p === "highest") return "幸福度最高者"
	return nat(p)
}
function stepText(st) {
	if (!st) return ""
	const n = st.n
	const sign = function (x) { return (x > 0 ? "+" : "") + x }
	switch (st.q) {
		case "infl": {
			const mode = st.mode === "exhaust" ? "弃置" : (st.mode === "recover" ? "取回" : "调整")
			return whoText(st.p) + " " + mode + " " + Math.abs(st.n) + " 影响力"
		}
		case "happy": return whoText(st.p) + " 幸福度 " + sign(n)
		case "unrest": return (st.r === "random" ? "随机区域" : regionName(st.r)) + " 动荡 " + sign(n)
		case "keg": return (st.r === "random" ? "随机区域" : regionName(st.r)) + " 火药桶 " + sign(n)
		case "uprising": {
			// v1.0.6：同 data.stepsText——补出卡面带的骰点修正（E-3 的 BC 标记 / E-46 的 +1）
			const uw = (st.r === "highest" || !st.r) ? "动荡最高区域" : regionName(st.r)
			let um = ""
			if (st.mod) um += "，骰点 " + sign(st.mod)
			if (st.modToken) um += "，每个「" + stratToken(st.modToken) + "」标记骰点 ±1"
			return "起义检定（" + uw + um + "）"
		}
		case "uprising_or_unrest": return "起义检定，若无起义则动荡 +1"
		case "choice": return "选择：" + (st.options || []).map(function (o) { return cnLabel(o.label) }).join(" / ")
		case "mil_recall": return "机动危机：依次选择是否将军队移回可用区"
		case "pick_player": return "选择一名玩家"
		case "each_player": return "每位玩家依次选择"
		case "unsettle": {
			// v1.0.6：同 data.stepsText——别把 League/Reparations/any 这些英文键拼进中文
			const uk = st.kind === "any" ? "任一国联/赔款" : (st.kind ? regionName(st.kind) : "")
			return "颠覆" + uk + "议题" + (st.count > 1 ? " ×" + st.count : "")
		}
		case "two_regions": return "选择一名玩家与两个区域：该玩家要么耗尽 4 影响力，要么这两个区域各 +1 动荡"
		case "return_waiting": return "归还某张等候室议题上的全部影响力（由决定者选择）"
		case "infl_per_token": return "每个「" + stratToken(st.token) + "」标记取回 " + n + " 影响力"
		case "unrest_per_token": return "每个「" + stratToken(st.token) + "」标记使" + regionName(st.r) + "动荡 +" + n
		case "mil_to_exhausted": return "每位玩家把 1 支已部署军队转入耗尽区（从你开始，以你结束；没有则跳过）"
		case "recover_all": return "收回全部影响力"
		case "unrest_from_settled": return "本张议题使哪些区域增加过动荡，这些区域各再 +" + (n || 1)
		case "unrest_settled": return "已结算议题相关区域动荡 +" + (n || 1)
		case "cond_uprising": return "若" + regionName(st.region) + "议题上没有「" + stratToken(st.token) + "」标记，则在" + regionName(st.region) + "进行起义检定"
		case "remove_keg_choose": return "支付 " + st.cost + " 影响力以移除 1 个火药桶"
		case "keg_paid": return "支付 " + st.cost + " 影响力使" + regionName(st.r) + "火药桶 +1"
		case "unrest_paid": return "支付 " + st.cost + " 影响力使" + regionName(st.r) + "动荡 " + sign(n)
		case "happy_paid": return "支付 " + st.cost + " 影响力使幸福度 " + sign(n)
		case "deploy_bonus": return "额外执行一次部署行动（可移动已部署军队），然后幸福度 +1"
		case "most_issues_exhaust": return "议题最多的玩家弃置影响力"
		case "controller_happy": return "控制者幸福度 " + sign(n)
		case "happy_per_deployed": return "每支已部署军队幸福度 " + sign(n)
		case "mil_available_optional": return "可获得 1 支可用军队"
		default: return st.q
	}
}
function stepsText(steps) {
	if (!steps || !steps.length) return ""
	return steps.map(stepText).join("；")
}
function condText(c) {
	switch (c.k) {
		case "per_token": return "每个「" + stratToken(c.token) + "」标记 " + (c.n > 0 ? "+" : "") + c.n + " 分"
		case "per_token_flag": return "每个带" + nat(c.flag) + "国旗的「" + stratToken(c.token) + "」标记 " + (c.n > 0 ? "+" : "") + c.n + " 分"
		case "per_issue_region": return "每张「" + regionName(c.region) + "」议题 " + (c.n > 0 ? "+" : "") + c.n + " 分"
		case "sign": return (c.negate ? "若" : "若") + c.who.map(nat).join("与") + (c.negate ? "拒签" : "签署") + "条约 " + (c.n > 0 ? "+" : "") + c.n + " 分"
		case "unrest_ge": return "每个动荡 ≥ " + c.n + " 的区域 +" + c.vp + " 分"
		case "unrest_le": return "每个动荡 ≤ " + c.n + " 的区域 +" + c.vp + " 分"
		case "per_military": return "每支未复员军队 +" + c.n + " 分"
		case "happy_x2": return "幸福度得分 ×2（再计一份）"
		case "regions_held": return "按控制议题覆盖的区域数计分：" + c.table.join(" / ")
		default: return c.k
	}
}

/* ---------- 棋盘点击 ---------- */
let moveSel = null   // deploy_pick 里被选中准备移动的军队所在区域（点来源格选中，点目标格完成）

/* 该格是否是"已部署军队"所在格且存在以它为起点的 move 动作 */
function isMoveSrc(rid, col) {
	if (!view || !view.actions || !Array.isArray(view.actions.move)) return false
	const dep = view.mil && view.mil[view.active] && view.mil[view.active].dep
	if (!dep || !dep[rid] || String(dep[rid]) !== String(col)) return false
	return view.actions.move.some(function (x) { return String(x).split("|")[0] === rid })
}

/* 指定起点军队、点目标格：在 move 动作里找 src|rid|col（跨区与同区换格都覆盖） */
function matchMoveFrom(src, rid, col) {
	if (!view || !view.actions || !Array.isArray(view.actions.move)) return null
	const hit = view.actions.move.filter(function (x) {
		const p = String(x).split("|")
		return p.length >= 3 && p[0] === src && p[1] === rid && String(p[2]) === String(col)
	})
	return hit.length ? hit[0] : null
}

function on_board(kind, d, ev) {
	if (!view) return
	if (kind === "cell") {
		const arg = d.region + "|" + d.col
		// 已选中一支军队：这次点击是移动目标（跨区 / 同区换格）
		if (moveSel) {
			const m = matchMoveFrom(moveSel, d.region, d.col)
			moveSel = null
			if (m) return send_action("move", m)
			toast("该格不是这支军队的合法目标，已取消选中")
			// 取消选中就到此为止：不要继续落到下面的部署分支——
			// 否则同一次点击既提示"已取消选中"又真的部署了一支军队（v1.0.5 修）
			return
		}
		if (is_action("deploy", arg)) return send_action("deploy", arg)
		// move 可能是单段 rid|col，也可能是跨区 src|rid|col：取第一个匹配该目标格的
		const mv = matchMove(d.region, d.col)
		if (mv) return send_action("move", mv)
		// 没有任何部署目标可点时，点军队所在格 = 选中它进入移动模式
		if (isMoveSrc(d.region, d.col)) {
			moveSel = d.region
			toast("已选中 " + regionName(d.region) + " 的军队：点击目标格完成移动（可跨区），点其他格取消")
			return
		}
		// two_regions 选区阶段：点击该区域任一格即选择该区域
		if (is_action("region", d.region)) return send_action("region", d.region)
		const st = view.regions[d.region]
		if (!st) return
		toast(regionName(d.region) + " 第 " + d.col + " 列 · 动荡 " + st.unrest + " · 火药桶 " + st.keg)
		return
	}
	openPreview(d.arg, d.kind, d.arg)
}

/* ---------- 卡牌详情 ---------- */
let cvEl = null
function closePreview() { if (cvEl) { cvEl.remove(); cvEl = null } }

function openPreview(id, kind, rawArg) {
	closePreview()
	if (!window.data) return
	if (!kind) {
		if (data.ISSUE_BY_ID[id]) kind = "issue"
		else if (data.EVENT_BY_ID[id]) kind = "event"
		else if (data.STRAT_BY_ID[id]) kind = "strat"
	}
	if (id && String(id).indexOf("from_discard:") === 0) {
		const i = Number(String(id).split(":")[1])
		id = view.discard[i]
		kind = "issue"
	}
	let src = "", title = "", sub = "", meta = "", body = ""
	if (kind === "issue") {
		const def = issueDef(id)
		if (!def) return
		src = data.cardImg("issue", id)
		title = def.zh
		sub = def.name
		const rg = VR[def.region]
		const it = (view.issues && view.issues[id]) || {}
		const ctrl = it.ctrl ? "　控制：" + nat(it.ctrl) : ""
		meta = "编号 " + (def.no || "?") + "　" + (rg ? rg.zh : def.region) + "　<b>" + (id === data.GAME_END_ID ? 7 : def.vp) + "★</b>" + ctrl +
			(def.noMilitary ? '　<span class="warn">禁止军事</span>' : "")
		body += '<div class="cv-infl">' + inflLine(id) + "</div>"
		body += '<ol class="cv-opts">'
		def.options.forEach(function (o, i) {
			const on = it.opt !== null && it.opt !== undefined && Number(it.opt) === i
			body += '<li class="' + (on ? "on" : "") + '"><b><span class="cv-opt-no">' + (i + 1) + "</span>" + escx(cnLabel(o.label)) + "</b><em>" +
				escx(o.eff.map(function (e) { return data.effectText(e) }).join(" · ")) + "</em></li>"
		})
		body += "</ol>"
		if (it.strat && it.strat.length) {
			body += '<div class="cv-sec">已放置战略标记：' + it.strat.map(function (t) {
				return stratToken(t.t) + (t.n ? "（" + nat(t.n) + "）" : "")
			}).join("、") + "</div>"
		}
	} else if (kind === "event") {
		const def = eventDef(id)
		if (!def) return
		src = data.cardImg("event", id)
		title = def.zh
		sub = def.name
		meta = "危机：" + (data.CRISIS_ZH[def.crisis.kind] || def.crisis.kind) +
			(def.inf ? "　·　可放 1 影响力控制" : "")
		const ctext = data.CRISIS_TEXT && data.CRISIS_TEXT[id]
		body += '<div class="cv-sec"><span class="k">危机事件</span>' +
			escx(ctext || stepText(def.crisis) || "见卡面上半部分") + "</div>"
		body += '<div class="cv-sec"><span class="k">会议事件' + (def.conf.opt ? "（可选）" : "（强制）") + "</span>" +
			escx(stepsText(def.conf.steps) || (data.stepsText ? data.stepsText(def.conf.steps) : "") || "无") + "</div>"
	} else {
		const def = stratDef(id)
		if (!def) return
		src = data.cardImg("strat", id)
		title = def.zh
		sub = def.name
		// 找持有者：VP 条件与「谁在持有」强相关（幸福度×2 就是按持有者算的）
		let owner = null
		for (const p in (view.strategyPick || {})) if (view.strategyPick[p] === id) owner = p
		meta = owner ? ("战略卡　持有：" + nat(owner)) : "战略卡　（仍在卡池，未被选走）"
		if (owner) {
			// 逐条显示当前能拿多少分，和选卡面板 / 胜利点明细同一套口径
			let total = 0
			body += '<div class="cv-sec"><span class="k">条件（当前局面预估）</span></div>'
			def.conds.forEach(function (c) {
				const vp = c.k === "happy_x2" ? happyVpFor(owner) : condVP(c, owner)
				total += vp
				body += '<div class="cv-cond"><span>' + escx(condText(c)) + "</span><b" +
					(vp === 0 ? ' class="zero"' : "") + ">+" + vp + "</b></div>"
			})
			body += '<div class="cv-cond cv-cond-sum"><span>合计</span><b>+' + total + "</b></div>"
			body += '<div class="cv-note">终局以正式计分为准；幸福度按当前名次档位折算。</div>'
		} else {
			def.conds.forEach(function (c) { body += '<div class="cv-sec">' + escx(condText(c)) + "</div>" })
		}
	}

	const wrap = document.createElement("div")
	wrap.className = "cv"
	cvEl = wrap
	// PoG 对话框结构：鞣色可拖拽头 + 白底正文；默认偏左上放置，可拖动
	const dw = Math.min(1080, innerWidth * 0.94), dh = Math.min(760, innerHeight * 0.9)
	const dl = Math.max(8, (innerWidth - dw) / 2 - 60), dt = Math.max(44, (innerHeight - dh) / 2 - 40)
	wrap.innerHTML = '<div class="cv-box" style="left:' + dl + "px;top:" + dt + "px;width:" + dw + "px;max-height:" + dh + 'px">' +
		'<div class="cv-head"><span class="cv-title">' + escx(title) + (sub ? " · " + escx(sub) : "") + '</span>' +
		'<button class="cv-x" title="关闭">×</button></div>' +
		'<div class="cv-body">' +
		'<div class="cv-img"><img src="' + src + '" alt=""></div>' +
		'<div class="cv-info">' +
		'<div class="cv-meta">' + meta + "</div>" + body +
		'<div class="cv-actions"></div></div></div></div>'
	document.body.appendChild(wrap)
	wrap.querySelector(".cv-x").onclick = closePreview
	wrap.addEventListener("click", function (e) { if (e.target === wrap) closePreview() })
	// 平台提供的拖拽工具（预览环境没有则跳过）
	try {
		if (typeof drag_element_with_mouse === "function") {
			drag_element_with_mouse(wrap.querySelector(".cv-box"), wrap.querySelector(".cv-head"))
		}
	} catch (e) { }

	// 结算选选项：直接把三个选项做成按钮（正常结算与起义重新结算两种入口）
	if (kind === "issue" && view.settle && view.settle.issue === id &&
		view.state === "settle_option" && view.actions && view.actions.pick_option !== undefined) {
		const def = issueDef(id)
		const bar0 = wrap.querySelector(".cv-actions")
		const opts = Array.isArray(view.actions.pick_option) ? view.actions.pick_option : [view.actions.pick_option]
		opts.forEach(function (i) {
			const o = def.options[Number(i)]
			if (!o) return
			const b = document.createElement("button")
			b.className = "primary"
			b.innerHTML = '<span class="cv-opt-no">' + (Number(i) + 1) + "</span>选【" + escx(cnLabel(o.label)) + "】<em>" +
				escx(o.eff.map(function (e) { return data.effectText(e) }).join(" · ")) + "</em>"
			b.onclick = function () { closePreview(); send_action("pick_option", i) }
			bar0.appendChild(b)
		})
	}
	if (kind === "issue" && view.state === "uprising_option" && view.uprising && view.uprising.issue === id &&
		view.actions && view.actions.pick !== undefined) {
		const def = issueDef(id)
		const bar0 = wrap.querySelector(".cv-actions")
		const opts = Array.isArray(view.actions.pick) ? view.actions.pick : [view.actions.pick]
		opts.forEach(function (i) {
			const o = def.options[Number(i)]
			if (!o) return
			const b = document.createElement("button")
			b.className = "primary"
			b.innerHTML = '<span class="cv-opt-no">' + (Number(i) + 1) + "</span>选【" + escx(cnLabel(o.label)) + "】<em>" +
				escx(o.eff.map(function (e) { return data.effectText(e) }).join(" · ")) + "</em>"
			b.onclick = function () { closePreview(); send_action("pick", i) }
			bar0.appendChild(b)
		})
	}

	// 上下文动作
	const acts = rawArg ? matchingActions(rawArg) : matchingActions(id)
	const bar = wrap.querySelector(".cv-actions")
	acts.forEach(function (n) {
		const b = document.createElement("button")
		b.className = "primary"
		b.textContent = actionLabel(n, id)
		b.onclick = function () { closePreview(); send_action(n, rawArg || id) }
		bar.appendChild(b)
	})
	if (kind === "event" && view.eventWaiting && view.eventWaiting.indexOf(id) >= 0) {
		// 等候室事件卡本身不可点操作
	}
	if (!bar.children.length && !acts.length) {
		// 不是自己的行动阶段时不必解释（顶栏已显示轮到谁），只有轮到自己却无操作时才提示
		if (view.actions) {
			const hint = document.createElement("div")
			hint.className = "cv-hint"
			hint.textContent = "这张卡暂时没有可做的操作"
			bar.appendChild(hint)
		}
	}
}

function inflLine(id) {
	const it = view.issues && view.issues[id]
	if (!it || !it.inf) return "影响力：无"
	const parts = []
	;["UK", "FR", "US", "IT"].forEach(function (p) {
		const n = it.inf[p] || 0
		if (n) parts.push(nat(p) + " " + n)
	})
	return "影响力：" + (parts.length ? parts.join("　") : "无")
}
/* ---------- 提示条 ---------- */
let toastEl = null, toastTimer = 0
function toast(text, ms) {
	if (!toastEl) {
		toastEl = document.createElement("div")
		toastEl.className = "toast"
		document.body.appendChild(toastEl)
	}
	toastEl.textContent = text
	toastEl.classList.add("on")
	clearTimeout(toastTimer)
	toastTimer = setTimeout(function () { toastEl.classList.remove("on") }, ms || 2200)
}

/* ---------- 动作条 ---------- */
const ACT_ORDER = [
	"pol_place", "pol_reclaim", "pol_settle",
	"mil_deploy", "mil_demob",
	"pick1", "pick2", "amount", "confirm", "bail", "cancel",
	"pick_option", "do_event", "skip",
	"adv_issue", "adv_event", "skip_adv_event", "return_issue", "place_inf", "no_inf",
	"from_discard", "draw_two", "deck_empty", "choose", "recall",
	"draw", "bid", "pass", "mod", "token_sign", "pick", "next", "end_turn", "stuck_pass",
	"us_place", "us_settle", "us_reclaim", "own", "us_skip",
	"deal_accept", "deal_decline", "deal_cancel",
	"pact_end", "pact_yes", "pact_no",
	"rewind_propose", "rewind_yes", "rewind_no",
]
let rewindChoosing = false  // 齿轮菜单「回退到回合…」点开时，动作条切换成目标选择面板
let dealOpen = false   // turn 阶段"谈判交易"面板开关（状态切换/提议成交时重置）

/* ---------- "轮到谁"判定（统一口径，v1.0.5） ----------
 * 普通对局：平台座位 === view.active。
 * 官方单人局（solo20）：平台座位恒为 US，但执掌势力会随 §20.9 换方，
 * 而 view.active 是**执掌势力**（syncActive 用 decider/turnOwner），
 * 所以直接比 window.player 会把"执掌国不是美国"的本人回合判成别人的回合——
 * 谈判交易、原位展开结算、撤销等整块消失（退回通用按钮循环）。 */
function isMyTurn() {
	if (!view) return false
	if (view.solo20) return window.player === "US" && view.solo20.me === view.active
	return !!window.player && window.player === view.active
}
/* "现在该我做决定？"（settle_option / uprising_option 这类 decider 态） */
function deciderIsMe() {
	if (!view) return false
	if (view.solo20) return window.player === "US" && view.decider === view.solo20.me
	return !!window.player && view.decider === window.player
}

function actionLabel(a, arg) {
	const d = String(arg === undefined || arg === null ? "" : arg)
	switch (a) {
		case "pol_place": return "放置影响力"
		case "pol_reclaim": return "回收影响力/军队"
		case "pol_settle": return "结算：" + issueName(d)
		case "mil_deploy": return "部署军队"
		case "mil_demob": return "复员军队"
		case "end_turn": return "结束回合"
		case "deal_offer": {
			// 形如 "FR|3|out"（对手|数量|方向）——由交易面板渲染，这里只作兜底
			const p = String(d).split("|")
			const dir = p[2] === "in" ? "对方送出" : "我送出"
			return "谈判：向 " + nat(p[0]) + " " + dir + " " + p[1] + " 个"
		}
		case "deal_cancel": return "撤回交易提议"
		case "deal_accept": return "接受交易"
		case "deal_decline": return "拒绝交易"
		case "pact_end": return "提议结束游戏"
		case "pact_yes": return "同意结束"
		case "pact_no": return "不同意"
		case "rewind_propose": return "回退"
		case "rewind_yes": return "同意回退"
		case "rewind_no": return "不同意回退"
		case "naval_owner": return d === "US" ? "放美国海军标记" : "放英国海军标记"
		case "token_sign": {
			// E-3「Add or Subtract 1 for each token」：方向由事件决定者选，一次性作用于整场检定
			const n = (view && view.uprising && view.uprising.tokenN) || 0
			return d === "-1" ? "每个标记 −1（合计 −" + n + "）" : "每个标记 +1（合计 +" + n + "）"
		}
		case "us_place": return "美国：放置影响力"
		case "us_reclaim": return "美国：回收影响力"
		case "us_settle": return "美国结算：" + issueName(d)
		case "us_skip": return "美国：本回合不行动"
		case "own": return Number(d) > 0 ? "自己同时回收 " + d : "不回收自己的影响力"
		case "stuck_pass": return "跳过回合（无合法行动）"
		case "pick1": return "① 选：" + issueName(d)
		case "pick2": return "② 选：" + issueName(d)
		case "amount": return "放 " + d + " 个"
		case "set_inf": return "回收 " + d + " 影响力"
		case "toggle_dep": return "撤回 " + regionName(d) + " 军队"
		case "confirm": return "确认"
		case "bail": return "返回"
		case "deploy": { const p = d.split("|"); return "部署到 " + regionName(p[0]) + " 第 " + p[1] + " 列" }
		case "move": {
			const p = d.split("|")
			if (p.length >= 3) return "从 " + regionName(p[0]) + " 移到 " + regionName(p[1]) + " 第 " + p[2] + " 列"
			return "移到 " + regionName(p[0]) + " 第 " + p[1] + " 列"
		}
		case "demob_avail": return "复员：可用军队（+" + demobGain("avail") + " 幸福）"
		case "demob_exh": return "复员：耗尽区军队（+" + demobGain("exh") + " 幸福）"
		case "demob_dep": return "复员：" + regionName(d) + " 军队（+" + demobGain("dep") + " 幸福）"
		case "cancel": return "取消"
		case "pick_option": {
			const it = view.settle && view.settle.issue
			const def = it && issueDef(it)
			const o = def && def.options[Number(d)]
			if (!o) return "选项 " + (Number(d) + 1)
			const fx = o.eff.map(function (e) { return data.effectText(e) }).join(" · ")
			return "选【" + cnLabel(o.label) + "】" + (fx ? "　" + fx : "")
		}
		case "do_event": return "执行会议事件"
		case "recall": {
			const p = String(d).split(":")
			if (p[0] === "dep") return "移回 " + regionName(p[1]) + " 的 1 支部署军队"
			if (p[0] === "exh") return "移回 1 支耗尽区军队"
			return "跳过（不执行）"
		}
		case "skip": return "跳过"
		case "adv_issue": return "推进议题：" + issueName(d)
		case "return_issue": {
			// E-6：等候室议题单选，带各国影响力明细，方便决定者权衡
			const it = view && view.issues && view.issues[d]
			const parts = []
			;["UK", "FR", "US", "IT"].forEach(function (p) {
				const n = (it && it.inf) ? (it.inf[p] || 0) : 0
				if (n) parts.push(nat(p) + " " + n)
			})
			return "归还：" + issueName(d) + (parts.length ? "（" + parts.join("　") + "）" : "")
		}
		case "adv_event": return "推进事件：" + eventName(d)
		case "skip_adv_event": return "跳过（无事件）"
		case "place_inf": return "放 1 影响力控制事件"
		case "no_inf": return "不控制"
		case "from_discard": {
			// 弃牌堆内容是公开信息（view.discard 前 6 张），标出是哪张
			const cid = view && view.discard && view.discard[Number(d)]
			return "弃牌堆第 " + (Number(d) + 1) + " 张" + (cid ? "：" + issueName(cid) : "") +
				(Number(d) ? "（-" + d + " 影响力）" : "（免费）")
		}
		case "draw_two": return "抽 2 张议题"
		case "deck_empty": return "牌库已空"
		case "choose": {
			// add_issue_pick：保留哪张议题；each_choice / choice：显示选项文本
			if (issueDef(d)) return "保留：" + issueName(d)
			const eq = view && view.eachQ
			if (eq && eq.options && eq.options[Number(d)]) return "选【" + eq.options[Number(d)].label + "】"
			const ch = view && view.choice
			if (ch && ch.options && ch.options[Number(d)]) return "选【" + ch.options[Number(d)].label + "】"
			return "选择"
		}
		case "draw": return "抽事件卡"
		case "bid": { const p = d.split("|"); return "出价 军队" + p[0] + " + 影响力" + p[1] }
		case "pass": return "放弃竞价"
		case "mod": return "骰点 " + (Number(d) > 0 ? "+" + d : d)
		case "pick": {
			// 选择状态（two_regions 等）：参数是选项索引，用 choice.options 的标签
			const ch0 = view && view.choice
			if (ch0 && ch0.options && ch0.options[Number(d)]) return "选【" + ch0.options[Number(d)].label + "】"
			// 起义重新结算（uprising_option）：动作参数是选项索引，直接显示选项文本
			if (/^\d+$/.test(String(d))) {
				const u = view && view.uprising
				const def = u && u.issue !== undefined ? issueDef(u.issue) : null
				const o = def && def.options && def.options[Number(d)]
				if (o) return "选【" + cnLabel(o.label) + "】"
			}
			return "选 " + pickName(d)
		}
		case "region": return "选 " + pickName(d)
		case "next": return "继续"
		default: return a + (d ? "：" + d : "")
	}
}
function pickName(d) {
	if (VN[d]) return nat(d)
	if (VR[d]) return regionName(d)
	if (issueDef(d)) return issueName(d)
	if (eventDef(d)) return eventName(d)
	if (stratDef(d)) return stratDef(d).zh
	return d
}
function demobGain(kind) {
	const g = (view.demob || []).filter(function (s) { return !s.by })
	return g.length ? g[0].n : 1
}

function renderActions() {
	const bar = document.getElementById("actionbar")
	if (!bar) return
	bar.innerHTML = ""
	lastRenderAt = Date.now()
	const src = view.actions
	// 协议结束（1.1.0）：pact_end 必须进 view.actions 才能通过平台 send_action 的 verb 校验，
	// 但它只属于齿轮菜单——动作条里过滤掉，避免非行动者看到一个孤零零的按钮。
	const acts = src ? Object.assign({}, src) : src
	if (acts) delete acts.pact_end
	// 1.1.1 同时表决：投票人可能不是当前行动者，按钮不能来自 view.actions（平台会误判「轮到你」），
	// 由服务端单独下发 view.pactVote，前端自己画两个按钮。
	const vote = !!view.pactVote
	if ((!acts || !Object.keys(acts).length) && !vote) { bar.classList.add("hidden"); return }
	bar.classList.remove("hidden")

	const st = document.createElement("div")
	st.className = "act-head"
	// 回合数与行动者显示在顶栏（用户要求 2026-10-21）
	st.textContent = vote
		? "协议结束表决 · 需 " + ((view.pact && view.pact.need) || "?") + "/" + ((view.pact && view.pact.total) || "?") + " 票"
		: "第 " + view.turn + " 回合 · " + nat(view.decider || view.active) + " 行动"
	bar.appendChild(st)
	// 二级界面"↩ 返回"放在动作条开头（醒目）：place/reclaim 的 bail、deploy/demob 的 cancel
	const actsNow = view.actions || {}
	if (view.state !== "turn" && (actsNow.bail !== undefined || actsNow.cancel !== undefined)) {
		const back0 = document.createElement("button")
		back0.className = "more"
		back0.textContent = "↩ 返回"
		back0.onclick = function () { guarded(function () { send_action(actsNow.bail !== undefined ? "bail" : "cancel") }) }
		bar.appendChild(back0)
	}

	// 协议结束表决（房规 v111）：当前表决人只看到同意/拒绝——
	// 若落到下面的 turn 分支，会先渲染"必选行动（0 选一）"之类空标签，所以提前收口
	// 回退表决（房规新增）：当前表决人只看到同意/拒绝——与 pact 同款提前收口
	// 1.1.1：表决期 view.actions 为 null（投票按钮走 view.pactVote），这里必须挡 null
	if (acts && acts.rewind_yes !== undefined) {
		const rc = view.rewind || {}
		const info = document.createElement("div")
		info.className = "bdinfo"
		info.innerHTML = "<b>" + (rc.by ? nat(rc.by) : "对方") +
			"</b> 提议回退到第 " + (rc.targetTurn || "?") + " 回合（" + (rc.targetOwner ? nat(rc.targetOwner) : "对方") + " 行动），你同意吗？"
		bar.appendChild(info)
		const by = document.createElement("button")
		by.type = "button"
		by.className = "primary"
		by.textContent = "同意回退"
		by.onclick = function () { guarded(function () { send_action("rewind_yes") }) }
		bar.appendChild(by)
		const bn = document.createElement("button")
		bn.type = "button"
		bn.textContent = "不同意"
		bn.onclick = function () { guarded(function () { send_action("rewind_no") }) }
		bar.appendChild(bn)
		return
	}
	// 回退目标选择（齿轮菜单点开时）：列出可回退的历史回合。
	// v1.0.5：服务端暴露的动作名与处理函数名必须一致——平台 send_action 会拿 verb 去
	// view.actions 里校验，旧代码暴露的是 "rewind"、这里发的却是 "rewind_propose"，
	// 校验失败被静默丢弃（回退功能整块不可用，界面无反应）。现统一为 rewind_propose。
	if (rewindChoosing && acts && acts.rewind_propose !== undefined) {
		const info = document.createElement("div")
		info.className = "bdinfo"
		info.textContent = "选择要回退到的回合（需其余各方全部同意）："
		bar.appendChild(info)
		let curId = -1
		;(view.rewindSnaps || []).forEach(function (s) { if (s.id > curId) curId = s.id })
		;(view.rewindSnaps || []).forEach(function (s) {
			if (s.id === curId) return
			const b = document.createElement("button")
			b.className = "more"
			b.textContent = "第 " + s.turn + " 回合 · " + nat(s.owner) + " 行动"
			b.onclick = function () {
				rewindChoosing = false
				send_action("rewind_propose", s.id)
			}
			bar.appendChild(b)
		})
		const cancel = document.createElement("button")
		cancel.textContent = "取消"
		cancel.onclick = function () { rewindChoosing = false; renderActions() }
		bar.appendChild(cancel)
		return
	}
	if (vote) {
		const pc = view.pact || {}
		const info = document.createElement("div")
		info.className = "bdinfo"
		info.innerHTML = "<b>" + (pc.by ? nat(pc.by) : "对方") +
			"</b> 提议按当前 VP 结束游戏（需 " + (pc.need || "?") + "/" + (pc.total || "?") +
			" 票同意，当前 " + (pc.yes || 0) + " 票赞成，还有 " + (pc.left || 0) + " 方未表决）"
		bar.appendChild(info)
		const by = document.createElement("button")
		by.type = "button"
		by.className = "primary"
		by.textContent = "同意结束"
		by.onclick = function () {
			if (Date.now() - pactSentAt < 1200) return
			pactSentAt = Date.now()
			if (!sendPactVote(true)) { pactSentAt = 0; toast("当前环境无法表决，请刷新页面重试") }
		}
		bar.appendChild(by)
		const bn = document.createElement("button")
		bn.type = "button"
		bn.textContent = "不同意"
		bn.onclick = function () {
			if (Date.now() - pactSentAt < 1200) return
			pactSentAt = Date.now()
			if (!sendPactVote(false)) { pactSentAt = 0; toast("当前环境无法表决，请刷新页面重试") }
		}
		bar.appendChild(bn)
		return
	}

	// —— 回合选择阶段：分组引导（必选三选一 / 可选），规则书 mandatory Political / optional Military ——
	// 只对当前行动者构建；等待中的交易对手方（view.state 仍是 turn，但有 deal_accept/decline）
	// 必须落到下面的通用渲染，否则他们的接受/拒绝按钮会被这个分支吞掉
	if (view.state === "turn" && isMyTurn()) {
		function grpLabel(t) {
			const s = document.createElement("span")
			s.className = "grp"
			// 手机窄屏（≤600px）：完整标签（"必选行动（3 选一）："）占 100+px，
			// 会把行动按钮整排挤出屏外，这里只留"必选/可选"，原文本放 title
			s.textContent = innerWidth <= 600 ? (t.indexOf("必选") === 0 ? "必选" : t.indexOf("可选") === 0 ? "可选" : t) : t
			s.title = t
			bar.appendChild(s)
		}
		function actBtn(name, arg, label, primary) {
			const b = document.createElement("button")
			b.textContent = label
			if (primary) b.classList.add("primary")
			b.onclick = function () {
				guarded(function () {
					// 平台约定：标量动作（actions[verb]===1）必须不带参调用，否则 includes 校验抛异常
					if (arg === null || arg === undefined) send_action(name)
					else send_action(name, arg)
				})
			}
			bar.appendChild(b)
		}
		// 选项数 = 可用的政治行动**种类**数（放置/回收/结算），不是可结算议题的张数——
		// 旧写法第三项取的是 pol_settle.length，桌面有 3 张可结算议题就写成"（5 选一）"（v1.0.5 修）
		const opts = (acts.pol_place !== undefined ? 1 : 0) + (acts.pol_reclaim !== undefined ? 1 : 0) +
			(Array.isArray(acts.pol_settle) && acts.pol_settle.length ? 1 : 0)
		const CIR = ["①", "②", "③", "④"]
		let pi = 0 // 动态编号：某项不可用时其余项顺延，不跳号
		if (acts.stuck_pass !== undefined && !opts) {
			grpLabel("必选行动（无合法政治行动）：")
			actBtn("stuck_pass", null, "跳过回合（规则强制结算）")
		} else {
			grpLabel("必选行动（" + opts + " 选一）：")
			if (acts.pol_place !== undefined) actBtn("pol_place", null, CIR[pi++] + " 放置影响力")
			if (acts.pol_reclaim !== undefined) actBtn("pol_reclaim", null, CIR[pi++] + " 回收影响力与军事")
			if (Array.isArray(acts.pol_settle) && acts.pol_settle.length) {
				if (settleOpen) {
					// 原位展开：编号选择要结算的议题
					const hint = document.createElement("div")
					hint.className = "act-hint"
					hint.innerHTML = "请选择要<b>结算</b>的议题："
					bar.appendChild(hint)
					acts.pol_settle.forEach(function (id, i) {
						actBtn("pol_settle", id, "选 " + issueName(id))
					})
					// 不设返回：列表展开时一级按钮仍在，选其他行动即离开；状态切换自动收起
				} else {
					const b3 = document.createElement("button")
					b3.textContent = CIR[pi++] + " 结算议题"
					b3.onclick = function () { settleOpen = true; renderActions() }
					bar.appendChild(b3)
				}
			}
		}
		let mi = 0
		if (acts.mil_deploy !== undefined || acts.mil_demob !== undefined) {
			grpLabel("可选行动：")
			if (acts.mil_deploy !== undefined) actBtn("mil_deploy", null, CIR[mi++] + " 部署军队")
			if (acts.mil_demob !== undefined) actBtn("mil_demob", null, CIR[mi++] + " 复员军队")
		}
		if (acts.end_turn !== undefined) actBtn("end_turn", null, "结束回合", true)
		// 协议结束（房规）已移入齿轮菜单（v113，用户 10-26：「提议结束游戏放在齿轮里」），
		// 不占动作条位置——它是低频且不可撤销的动作，与「结束回合」并排容易误点
		// 撤销（v101）：一次撤掉整个上一步行动（只在回合态可撤；结算/抽牌/交易成交后封存）
		if (acts.undo !== undefined) {
			const ub = document.createElement("button")
			ub.type = "button"
			ub.textContent = "↩ 撤销"
			ub.title = "撤销你的上一步行动（结算议题、抽牌、掷骰、交易成交之后不可再撤）"
			ub.onclick = function () { guarded(function () { send_action("undo") }) }
			bar.appendChild(ub)
		}
		// 谈判交易（规则书 §16.5）：不占政治行动的场外交易；待成交时显示提示
		if (Array.isArray(acts.deal_offer)) {
			if (dealOpen && !view.deal) renderDealPanel(bar, acts)
			else {
				const b = document.createElement("button")
				b.type = "button"
				b.textContent = "谈判交易"
				b.title = "规则书 §16.5：把至多 6 个影响力经耗尽区转给另一名玩家（对方接受后生效，回合结束失效）"
				b.onclick = function () { dealOpen = true; renderActions() }
				bar.appendChild(b)
			}
		}
		if (view.deal) {
			const info = document.createElement("div")
			info.className = "bdinfo"
			info.innerHTML = "待成交：<b>" + nat(view.deal.from) + "</b> 把 <b>" + view.deal.n +
				"</b> 个影响力移入耗尽区，<b>" + nat(view.deal.to) + "</b> 从自己的耗尽区取回等量（接受后生效，回合结束失效）"
			bar.appendChild(info)
			// v1.0.5：发起方要能撤回——服务端一直下发 deal_cancel，但这一段 return 得早，
			// 通用按钮循环跑不到它，结果只能干等回合结束失效
			if (acts.deal_cancel !== undefined) {
				const bc = document.createElement("button")
				bc.type = "button"
				bc.textContent = actionLabel("deal_cancel")
				bc.title = "撤回这条交易提议（对手还没表态时可撤）"
				bc.onclick = function () { guarded(function () { send_action("deal_cancel") }) }
				bar.appendChild(bc)
			}
		}
		return
	}

	// 待成交交易的对手方视角：提示 + 接受/拒绝（generic 循环渲染按钮）
	if (view.deal && acts.deal_accept !== undefined) {
		const info = document.createElement("div")
		info.className = "bdinfo"
		const d = view.deal
		const meSeat2 = (view.solo20 && view.solo20.me) || window.player
		// v1.0.6：方向别写反——from 是送出方（可用 → 耗尽），to 是接收方（耗尽 → 可用）。
		// 旧版不分角色统一写"让你从自己的耗尽区取回"，dir="in" 时接受方其实是送出方。
		info.innerHTML = "<b>" + nat(d.from) + "</b> → <b>" + nat(d.to) + "</b>：送出方把 <b>" + d.n +
			"</b> 个影响力从可用区移入耗尽区，接收方从自己的耗尽区取回等量" +
			(d.from === meSeat2 ? "（<b>你是送出方</b>）" : "（<b>你是接收方</b>）") + "：接受后立即结算"
		bar.appendChild(info)
	}

	// 子阶段提示：由平台渲染到 #prompt 元素（play.html 顶栏内），此处不再重复显示
	if (view.bid && view.bid.best) {
		const info = document.createElement("div")
		info.className = "bdinfo"
		info.innerHTML = "最高：" + nat(view.bid.best.by) + " 军队 " + view.bid.best.mil + " + 影响 " + view.bid.best.inf
		bar.appendChild(info)
	}
	if (view.uprising && view.uprising.issue) {
		const info = document.createElement("div")
		info.className = "bdinfo"
		info.innerHTML = "被颠覆：" + issueName(view.uprising.issue)
		bar.appendChild(info)
	}

	if (Array.isArray(acts.bid)) { renderBidPanel(bar, acts); return }

	// 部署/移动：默认引导到棋盘点击，避免动作条被几十个坐标刷屏
	if (!expanded && (Array.isArray(acts.deploy) || Array.isArray(acts.move))) {
		const hint = document.createElement("div")
		hint.className = "act-hint"
		hint.innerHTML = Array.isArray(acts.deploy) ? "在地图上点击<b>绿色格子</b>部署军队" : "在地图上点击<b>蓝色格子</b>移动军队"
		bar.appendChild(hint)
	}

	// 可用量上下文提示（地图四角可用池较小，动作条里再给一份文字提示）
	// v1.0.6：solo20 的池子挂在**执掌势力**上，平台座位（恒 US）是 bot 的池——旧版显示别人的数字
	const meSeat = (view.solo20 && view.solo20.me) || window.player
	if (meSeat && view.infl && view.infl[meSeat] && (acts.pol_place !== undefined ||
		acts.mil_deploy !== undefined || acts.mil_demob !== undefined ||
		Array.isArray(acts.deploy) || Array.isArray(acts.move))) {
		const info = document.createElement("div")
		info.className = "bdinfo"
		info.innerHTML = "可用：影响力 <b>" + (view.infl[meSeat].avail || 0) + "</b> · 军队 <b>" +
			((view.mil[meSeat] && view.mil[meSeat].avail) || 0) + "</b>"
		bar.appendChild(info)
	}

	// 放置影响力数量：专用下拉面板（替代散落的采样按钮）
	if (Array.isArray(acts.amount)) renderAmountPanel(bar, acts)

	// 回收影响力：下拉面板（默认最大）替代 0..6 一堆按钮（用户 10-24 要求精简）
	if (view.state === "reclaim" && Array.isArray(acts.set_inf)) { renderReclaimPanel(bar, acts); return }

	const stratOnly = Array.isArray(acts.pick) && acts.pick.length &&
		acts.pick.every(function (id) { return !!stratDef(id) })

	const groups = []
	Object.keys(acts).forEach(function (a) {
		const v = acts[a]
		if (!expanded && stratOnly && a === "pick") return
		if (!expanded && (a === "deploy" || a === "move")) return
		if (a === "amount") return // 已由 renderAmountPanel 渲染
		if (a === "deal_offer") return // 已由 renderDealPanel 渲染
		if (view.state === "reclaim" && (a === "set_inf" || a === "toggle_dep" || a === "confirm")) return // 回收面板
		if (a === "bail" || a === "cancel") return // 返回动作由末尾专用"↩ 返回"按钮渲染，避免重复
		if (a === "choose" && view.state === "add_issue_pick") return // 抽二选一由双卡面板渲染
		if (v === 1) groups.push({ a: a, arg: null, label: actionLabel(a) })
		else if (Array.isArray(v)) v.forEach(function (x) { groups.push({ a: a, arg: x, label: actionLabel(a, x) }) })
		else groups.push({ a: a, arg: v, label: actionLabel(a, v) })
	})
	groups.sort(function (x, y) {
		const ix = ACT_ORDER.indexOf(x.a), iy = ACT_ORDER.indexOf(y.a)
		return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy)
	})
	const limit = expanded ? 40 : 14
	groups.slice(0, limit).forEach(function (g) {
		const b = document.createElement("button")
		// 必选政治行动 / 可选军事行动：按钮内加标签区分（规则书：mandatory Political / optional Military）
		if (g.a === "pol_place" || g.a === "pol_reclaim" || g.a === "pol_settle" || g.a === "stuck_pass") {
			b.innerHTML = '<b class="tag">必选</b>' + escx(g.label)
		} else if (g.a === "mil_deploy" || g.a === "mil_demob") {
			b.innerHTML = '<b class="tag opt">可选</b>' + escx(g.label)
		} else {
			b.textContent = g.label
		}
		if (g.a === "end_turn" || g.a === "confirm" || g.a === "do_event") b.classList.add("primary")
		// two_regions：选满 2 个区域才能确认（否则点了只会"[无效]"，玩家看不出还差什么）
		if (g.a === "confirm" && view.state === "two_regions") {
			const got = (view.twoRegions && view.twoRegions.regions) ? view.twoRegions.regions.length : 0
			b.textContent = "确认（已选 " + got + "/2）"
			if (got < 2) { b.disabled = true; b.classList.remove("primary"); b.classList.add("disabled") }
		}
		b.onclick = function () {
			guarded(function () {
				// 平台约定：数组值动作带参数；标量值（1）不带参（否则 .includes 会抛）
				const raw = acts[g.a]
				if (Array.isArray(raw)) send_action(g.a, g.arg)
				else send_action(g.a)
			})
		}
		bar.appendChild(b)
	})
	if (groups.length > limit) {
		const m = document.createElement("button")
		m.className = "more"
		m.textContent = "更多（还有 " + (groups.length - limit) + " 项）"
		m.onclick = function () { expanded = true; renderActions() }
		bar.appendChild(m)
	}
	if (expanded) {
		const m = document.createElement("button")
		m.className = "more"
		m.textContent = "收起"
		m.onclick = function () { expanded = false; renderActions() }
		bar.appendChild(m)
	}
}

/* 放置影响力数量：双下拉自由分配（规则书：两议题各自取得多数即可，余量可放任一边）
 * 合法组合由 rules 以 "n1|n2" 字符串给出（平台按 indexOf 校验），面板从组合对取值 */
function renderAmountPanel(bar, acts) {
	const pairs = (acts.amount || []).map(String)
	if (!pairs.length) return
	const pl = view.place
	const n1s = []
	pairs.forEach(function (p) { const n = Number(p.split("|")[0]); if (n1s.indexOf(n) < 0) n1s.push(n) })
	n1s.sort(function (a, b) { return a - b })
	const n2sFor = function (n1) {
		const out = []
		pairs.forEach(function (p) { const pp = p.split("|"); if (Number(pp[0]) === n1 && out.indexOf(Number(pp[1])) < 0) out.push(Number(pp[1])) })
		return out.sort(function (a, b) { return a - b })
	}
	const needA = pl && pl.a ? pl.a.need : n1s[0]
	const needB = pl && pl.b ? pl.b.need : n2sFor(n1s[0])[0]
	const nameA = pl && pl.a ? escx(issueName(pl.a.id)) : "议题①"
	const nameB = pl && pl.b ? escx(issueName(pl.b.id)) : "议题②"
	const box = document.createElement("div")
	box.className = "bidbox"
	box.innerHTML =
		'<label>' + nameA + '（至少 ' + needA + '）<select class="a1">' +
		n1s.map(function (n) { return "<option>" + n + "</option>" }).join("") + "</select></label>" +
		'<label>' + nameB + '（至少 ' + needB + '）<select class="a2"></select></label>'
	bar.appendChild(box)
	const s1 = box.querySelector(".a1"), s2 = box.querySelector(".a2")
	function sync2() {
		// 议题①选定后，议题②选项随合法组合联动（合计不超过可用量）
		const cur = Number(s2.value)
		const n2s = n2sFor(Number(s1.value))
		s2.innerHTML = n2s.map(function (n) { return "<option>" + n + "</option>" }).join("")
		if (n2s.indexOf(cur) >= 0) s2.value = String(cur)
	}
	s1.onchange = sync2
	sync2()
	const ok = document.createElement("button")
	ok.className = "primary"
	ok.textContent = "确认放置"
	ok.onclick = function () {
		const arg = Number(s1.value) + "|" + Number(s2.value)
		if (!is_action("amount", arg)) { toast("非法数量组合"); return }
		send_action("amount", arg)
	}
	bar.appendChild(ok)
}

/* 竞价：数值选择面板 */
function renderBidPanel(bar, acts) {
	const pairs = acts.bid.map(function (s) { return String(s).split("|").map(Number) })
	const maxM = Math.max.apply(null, pairs.map(function (p) { return p[0] }))
	const maxI = Math.max.apply(null, pairs.map(function (p) { return p[1] }))
	const box = document.createElement("div")
	box.className = "bidbox"
	box.innerHTML = '<label>军队 <select class="bm">' +
		range(0, maxM).map(function (i) { return "<option>" + i + "</option>" }).join("") +
		'</select></label><label>影响力 <select class="bi">' +
		range(0, maxI).map(function (i) { return "<option>" + i + "</option>" }).join("") +
		"</select></label>"
	bar.appendChild(box)
	const bm = box.querySelector(".bm"), bi = box.querySelector(".bi")
	// 默认给一个最小可行组合
	const first = pairs.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1] })[0]
	if (first) { bm.value = String(first[0]); bi.value = String(first[1]) }
	const ok = document.createElement("button")
	ok.className = "primary"
	ok.textContent = "出价"
	ok.onclick = function () {
		const arg = bm.value + "|" + bi.value
		if (!is_action("bid", arg)) { toast("这个组合不够压过当前最高价"); return }
		send_action("bid", arg)
	}
	bar.appendChild(ok)
	if (acts.pass !== undefined) {
		const p = document.createElement("button")
		p.textContent = "放弃竞价"
		p.onclick = function () { send_action("pass") }
		bar.appendChild(p)
	}
}
function range(a, b) { const r = []; for (let i = a; i <= b; i++) r.push(i); return r }

/* 谈判交易面板（规则书 §16.5）：选对手 + 数量 + 方向；不占政治行动 */
function renderDealPanel(bar, acts) {
	// v1.0.6：solo20 里平台座位恒为 US，**执掌势力**才是"我"——旧版拿 window.player 当自己，
	// 结果把自己执掌的国家列进对手、却漏掉美国（想跟美国交易根本选不到）。
	const me = (view.solo20 && view.solo20.me) || window.player
	const others = (view.roles || []).filter(function (p) { return p !== me })
	const box = document.createElement("div")
	box.className = "bidbox dealbox"
	box.innerHTML = '<span class="deal-h">谈判交易（规则 §16.5，至多 6 个，经耗尽区中转）</span>' +
		'<label>对手 <select class="dp">' + others.map(function (p) { return "<option>" + nat(p) + "</option>" }).join("") + "</select></label>" +
		'<label>数量 <select class="dn">' + range(1, 6).map(function (i) { return "<option>" + i + "</option>" }).join("") + "</select></label>"
	bar.appendChild(box)
	const sp = box.querySelector(".dp"), sn = box.querySelector(".dn")
	const btn = function (txt, dir, cls) {
		const b = document.createElement("button")
		b.type = "button"
		b.textContent = txt
		if (cls) b.className = cls
		b.onclick = function () {
			const to = others[sp.selectedIndex]
			const n = Number(sn.value)
			const arg = to + "|" + n + "|" + dir
			if (!is_action("deal_offer", arg)) { toast(dir === "out" ? "你的可用影响力不足" : "对方可用影响力不足"); return }
			dealOpen = false
			send_action("deal_offer", arg)
		}
		return b
	}
	bar.appendChild(btn("我送出", "out"))
	bar.appendChild(btn("对方送出", "in"))
	const tip = document.createElement("span")
	tip.className = "act-hint"
	tip.textContent = "规则 §16.5：送出方把影响力移入自己的耗尽区，接收方从自己的耗尽区取回等量（上限 6，双方总量不变）。接受后生效，回合结束失效。"
	bar.appendChild(tip)
}

/* 回收影响力面板：下拉选数（默认最大，服务端已给默认值）+ 撤回已部署军队开关 + 确认 */
function renderReclaimPanel(bar, acts) {
	const cur = (view.reclaim && view.reclaim.inf) || 0
	const opts = (acts.set_inf || []).map(Number).sort(function (a, b) { return a - b })
	const box = document.createElement("div")
	box.className = "bidbox"
	box.innerHTML = '<label>回收影响力 <select class="ri">' +
		opts.map(function (n) { return "<option" + (n === cur ? " selected" : "") + ">" + n + "</option>" }).join("") +
		"</select>（默认最大）</label>"
	bar.appendChild(box)
	// 撤回已部署军队（可多选，复用 toggle_dep）
	const curDep = (view.reclaim && view.reclaim.dep) || []
	;(acts.toggle_dep || []).forEach(function (reg) {
		const on = curDep.indexOf(reg) >= 0
		const b = document.createElement("button")
		b.type = "button"
		b.textContent = (on ? "· " : "") + "撤回 " + regionName(reg) + " 军队"
		if (on) b.classList.add("on")
		b.onclick = function () { guarded(function () { send_action("toggle_dep", reg) }) }
		box.appendChild(b)
	})
	const ok = document.createElement("button")
	ok.className = "primary"
	ok.textContent = "确认回收"
	ok.onclick = function () { guarded(function () { send_action("confirm") }) }
	box.appendChild(ok)
	const sel = box.querySelector(".ri")
	sel.onchange = function () { guarded(function () { send_action("set_inf", Number(sel.value)) }) }
}

function renderHud() {
	// 原 HUD 药丸已拆分：回合/行动者 → 顶栏 act-head；VP → 侧栏各国行（renderRoleVP）
	renderEnd()
}

/* VP 显示到侧栏国家行（用户要求 2026-10-21） */
function renderRoleVP() {
	if (!view.scored) return
	view.scored.forEach(function (r) {
		const el = document.getElementById("role_" + r.p)
		if (!el) return // 非玩家国（如 3 人局的日本）没有角色行
		let chip = el.querySelector(".vp-chip")
		if (!chip) {
			chip = document.createElement("span")
			chip.className = "vp-chip"
			const stat = el.querySelector(".role_stat") || el
			stat.appendChild(chip)
		}
		chip.textContent = "VP " + r.total
	})
	// RTT 上国家行是无色白框（平台自带 CSS 压过我们的样式表）——用内联样式强制染国家色
	colorRoleRows()
}

/* 按真实回合环（view.roles）重排侧栏国家行，使其与开局日志"顺时针顺序"一致。
 * 只移动 DOM 顺序、不改元素 id：role_<me> 高亮、VP 徽章（按 id 匹配）均不受影响。
 * default 顺序时 view.roles 恰好等于座位序 → 重排是 no-op；random/指定顺序时即实际顺序。
 * 不在环里的行（2p 局的 US、观察者等非国家行）保持原样、追加到末尾。 */
function orderRoleRows(view) {
	const box = document.getElementById("roles")
	if (!box || !view) return
	const rows = Array.prototype.slice.call(box.querySelectorAll(".role"))
	const inRing = {}
	;(view.roles || []).forEach(function (p) { inRing["role_" + p] = true })
	// 1) 按环序 append 对应行（appendChild 移动已有节点，末尾即环序）
	;(view.roles || []).forEach(function (p) {
		const el = document.getElementById("role_" + p)
		if (el) box.appendChild(el)
	})
	// 2) 不在环里的行（2p 的 US、观察者）追加到末尾
	rows.forEach(function (el) {
		if (!inRing[el.id]) box.appendChild(el)
	})
}

/* 国家行染色（内联样式，不依赖平台 CSS）：与顶栏 SEAT_COLOR 同源 */
function colorRoleRows() {
	const rows = document.querySelectorAll("#roles .role")
	rows.forEach(function (el) {
		let key = null
		const m = el.id.match(/role_([A-Z]{2})/)
		if (m && SEAT_COLOR[m[1]]) key = m[1]
		else {
			const nm = (el.querySelector(".role_name") || {}).textContent || ""
			for (const r in VN) if (VN[r] && VN[r].zh && nm.indexOf(VN[r].zh) >= 0) { key = r; break }
		}
		if (!key) { // 观察者等非国家行
			el.style.background = "#e9e9e9"
			el.style.borderLeft = "4px solid #999"
			el.style.color = "#333"
			return
		}
		el.style.background = SEAT_COLOR[key]
		el.style.borderLeft = "4px solid " + SEAT_COLOR[key]
		el.style.color = "#fff"
		const as = el.querySelectorAll("a")
		for (let i = 0; i < as.length; i++) as[i].style.color = "#fff"
		const info = el.querySelector(".role_info")
		if (info) info.style.color = "#000"
	})
}

/* ============================================================================
 *  胜利点明细面板（菜单项，仿 PoG 记分表）
 *  - 合计/小计一律取服务端 view.scored（rules.js score_player），前端只负责把每一类
 *    拆成条目；即使镜像公式走偏，总分也不会错。
 *  - 类别不写死数量：按 detail 的 label 顺序渲染，将来 rules 加类别自动跟上。
 *  - 布局：四国并排成列（桌面 4 列 / 窄屏 2 列），明细一次展完，不折叠、不滚动。
 * ========================================================================== */
let vpEl = null
/* 胜利点面板里被折叠的分类名集合（按分类名记，重渲染/重开面板后保留）。
 * 默认空 = 全部展开；用户点某个分类头可单独把它收起，再次点展开。 */
let vpCollapsed = {}
const VP_REGION_ZH = {
	Europe: "欧洲", Balkans: "巴尔干", "Middle East": "中东", Africa: "非洲", Pacific: "太平洋",
	Reparations: "赔款", League: "国联", None: "无",
}
function vpRegion(r) { return VP_REGION_ZH[r] || regionName(r) }
function vps(n) { return n > 0 ? "+" + n : String(n) }

/* 幸福度档位：返回 {pos 名次(并列同名次), pts 得分(未含归零惩罚), tie 是否并列} —— 与 rules.js score_player 同规则 */
function happyRankOf(p) {
	const roles = (view.roles || []).slice()
	roles.sort(function (a, b) { return (view.happy[b] || 0) - (view.happy[a] || 0) })
	const scale = roles.length === 4 ? [6, 4, 2, 0] : (roles.length === 3 ? [6, 3, 0] : [6, 0])
	let prevH = null, prevP = null, prevPos = 0, out = { pos: 0, pts: 0, tie: false }
	roles.forEach(function (x, i) {
		const tie = prevH !== null && (view.happy[x] || 0) === prevH
		let pts, pos
		if (tie) { pts = prevP; pos = prevPos } // 同分沿用上一档（名次与得分都并列）
		else { pts = scale[i] !== undefined ? scale[i] : 0; pos = i + 1; prevH = view.happy[x]; prevP = pts; prevPos = pos }
		if (x === p) out = { pos: pos, pts: pts, tie: tie }
	})
	return out
}

/* 某一类的逐条明细（小计不在这里算；文字尽量短，列宽有限，完整文本放 title） */
function vpItems(label, p) {
	const out = []
	if (label === "控制议题") {
		((view.settled || {})[p] || []).forEach(function (id) {
			const d = issueDef(id)
			const end = !!(window.data && id === data.GAME_END_ID)
			out.push({ n: (d ? d.zh : id) + (end ? " ★终局" : ""), v: end ? 7 : (d ? d.vp : 0) })
		})
	} else if (label === "旗标标记") {
		((view.settled || {})[p] || []).forEach(function (id) {
			const it = (view.issues || {})[id]
			if (!it || !it.strat) return
			const d = issueDef(id)
			it.strat.forEach(function (s) {
				if ((s.t === "NV" || s.t === "EM") && s.n === p) {
					out.push({ n: (d ? d.zh : id) + " · " + stratToken(s.t), v: 1 })
				}
			})
		})
	} else if (label === "战略卡") {
		const card = stratDef((view.strategyPick || {})[p])
		if (card) {
			card.conds.forEach(function (c) {
				out.push({ n: condText(c), v: c.k === "happy_x2" ? happyVpFor(p) : condVP(c, p) })
			})
		}
	} else if (label === "幸福度") {
		const h = (view.happy || {})[p] || 0
		const r = happyRankOf(p)
		out.push({ n: "幸福度 " + h + (r.pos ? " · 第 " + r.pos + (r.tie ? " 名（并列）" : " 名") : ""), v: r.pts })
		if (h === 0) out.push({ n: "归零惩罚", v: -5 })
	}
	return out
}

function toggleVpPanel() {
	if (vpEl) { vpEl.remove(); vpEl = null; syncVpBtn(); return } // 再点一次关闭
	if (typeof view === "undefined" || !view) { toast("对局尚未开始"); return }
	vpEl = document.createElement("div")
	vpEl.id = "vp_panel"
	vpEl.className = "vp"
	document.body.appendChild(vpEl)
	try {
		if (typeof drag_element_with_mouse === "function") drag_element_with_mouse("#vp_panel", "#vp_panel .vp-head")
	} catch (e) { }
	renderVpPanel()
	syncVpBtn()
}

/* 模组在平台上的基准目录：游戏页与大厅目录不同，相对路径会 404（RTT 实测）。
 * 用脚本自身 src 在加载时捕获的 MOD_BASE，不再依赖 pathname 是否带尾斜杠。 */
function modBase() {
	return MOD_BASE
}

/* 齿轮菜单里的文档链接（规则书 / PDF）。
 * 不用平台的 add_main_menu_item_link：那个函数会把以 "/" 开头的地址补一次 SITE_PREFIX
 * （线上是 /ga），拼接一旦重叠就变成 /ga/ga/... → 404，而且它给的是同标签跳转，
 * 会被平台的菜单点击/SPA 路由吞掉。这里自己建 <a target="_blank">：
 *   · href 用 MOD_BASE 拼出来的绝对地址，永远不经过前缀改写
 *   · 新标签打开，不打断对局页
 *   · 用 data-doc 标记，on_init 重跑时只更新 href，不会插出第二份 */
function addDocLink(key, text, url) {
	const popup = document.querySelector("#toolbar details menu")
	if (!popup) { console.error("[versailles1919] 找不到齿轮菜单，文档链接未添加：" + text); return null }
	const sep = popup.querySelector(".separator")
	let li = popup.querySelector('li[data-doc="' + key + '"]')
	if (!li) {
		li = document.createElement("li")
		li.dataset.doc = key
		const a = document.createElement("a")
		a.target = "_blank"
		a.rel = "noopener"
		li.appendChild(a)
		if (sep) popup.insertBefore(li, sep)
		else popup.appendChild(li)
	}
	const a = li.firstChild
	a.href = url
	a.textContent = text
	return li
}

/* 非行动者发起协议结束：平台 send_action 只认 view.actions[verb]，而非行动者不能有
 * view.actions（否则 is_your_turn 会把标签页误标成"轮到你"）。这里直接发一次原始 action，
 * 服务端 pactBlockReason 仍会做全部校验；replay/debug 模式不发送。 */
function sendPactEnd() {
	if (typeof send_message !== "function") return false
	if (typeof params !== "undefined" && params && (params.mode === "replay" || params.mode === "debug")) return false
	send_message("action", ["pact_end", null, typeof game_cookie !== "undefined" ? game_cookie : 0])
	return true
}
/* 同时表决（1.1.1）：投票人常常不是当前行动者，而 send_action 只认 view.actions 里的 verb，
 * 所以和 sendPactEnd 一样直接发一次原始 action。服务端 pactVote 仍会校验"是不是参战方、投过没有"。 */
function sendPactVote(yes) {
	if (typeof send_message !== "function") return false
	if (typeof params !== "undefined" && params && (params.mode === "replay" || params.mode === "debug")) return false
	send_message("action", [yes ? "pact_yes" : "pact_no", null, typeof game_cookie !== "undefined" ? game_cookie : 0])
	return true
}
/* 齿轮菜单里的「提议结束游戏」（房规，v113 由回合动作条移入齿轮——用户 10-26 要求）。
 * 菜单项**常驻**（让玩家知道有这个功能）；1.1.0 起不再要求轮到自己——只要服务端下发了
 * acts.pact_end（自己是当前行动者）或 view.pactCanStart（非行动者但可发起）就可点，
 * 其余时候置灰并给 toast。菜单节点可能被平台重建，所以按 data-act 标记保活。 */
function ensurePactItem() {
	const popup = document.querySelector("#toolbar details menu")
	if (!popup) return null
	let li = popup.querySelector('li[data-act="pact_end"]')
	if (!li) {
		li = document.createElement("li")
		li.dataset.act = "pact_end"
		li.textContent = "提议结束游戏"
		li.title = "房规：提议按当前 VP 结束游戏，需严格多数（4 方 3 票 / 3 方 2 票；2 人局即双方同意）。任意玩家都可发起、不必轮到自己，同一人每回合限一次；发起不消耗行动，未达多数则继续对局"
		// 原长文案存进 dataset（syncPactItem 每轮会拼上"现在能否发起/为什么不能"）
		li.dataset.tip = li.title
		li.onclick = function () {
			// 动态插入的项要自己收菜单（平台的"点外关闭"只绑初始化时的节点）
			if (typeof close_toolbar_menus === "function") close_toolbar_menus(null)
			// 1.1.1：可用性只信服务端视图。旧版先 add("disabled") 再进 guarded()，
			// 一旦被 350ms 陈旧点击防护吞掉就是"消息没发 + 已置灰 + 没有新 state → 永久灰死"。
			const a = (view && view.actions) || {}
			const okNow = a.pact_end !== undefined || !!(view && view.pactCanStart)
			if (!okNow) {
				toast("现在不能提议结束：" + ((view && view.pactBlock) || "当前状态不允许"))
				return
			}
			// 时间锁只防同一帧/连点，不是状态锁——每次失败都不会留下不可恢复的灰态
			if (Date.now() - pactSentAt < 1200) return
			pactSentAt = Date.now()
			if (a.pact_end !== undefined) send_action("pact_end")
			else if (!sendPactEnd()) { pactSentAt = 0; toast("当前环境无法发起，请刷新页面重试") }
		}
		popup.appendChild(li)
	}
	return li
}
/* 刷新可用态：菜单常驻，不可用时调暗（原因在点击时用 toast 说明） */
function syncPactItem() {
	const li = ensurePactItem()
	if (!li) return
	const a = (view && view.actions) || {}
	// 1.1.0：当前行动者看 view.actions.pact_end；非行动者看单独的 view.pactCanStart
	// （不能给非行动者下发 view.actions，平台会误判"轮到你"）。
	const okNow = a.pact_end !== undefined || !!(view && view.pactCanStart)
	li.classList.toggle("disabled", !okNow)
	li.setAttribute("aria-disabled", okNow ? "false" : "true")
	// 1.1.1：把"为什么不能点"写进悬浮提示（原因由服务端 pactBlockReason 下发，前端不自己猜）
	const base = li.dataset.tip || (li.dataset.tip = li.title)
	li.title = base + (okNow ? "\n现在可以发起" : "\n现在不能发起：" + ((view && view.pactBlock) || "当前状态不允许"))
}

/* 齿轮菜单里的「回退到回合…」（房规新增）。菜单项常驻，只有「轮到自己行动 + acts.rewind 存在」时可点；
 * 点击不是直接发动作，而是把动作条切换成"选择目标回合"面板（rewindChoosing），选中后发 rewind_propose。 */
function ensureRewindItem() {
	const popup = document.querySelector("#toolbar details menu")
	if (!popup) return null
	let li = popup.querySelector('li[data-act="rewind"]')
	if (!li) {
		li = document.createElement("li")
		li.dataset.act = "rewind"
		li.textContent = "回退到回合…"
		li.title = "房规：选一个历史回合发起回退，需其余各方全部同意（AI 一律同意）。发起不消耗行动，有人反对则继续对局"
		li.onclick = function () {
			if (typeof close_toolbar_menus === "function") close_toolbar_menus(null)
			if (li.classList.contains("disabled")) {
				toast(rewindBlockReason(), 3500)
				return
			}
			rewindChoosing = true
			renderActions()
		}
		popup.appendChild(li)
	}
	return li
}
/* 回退不可用的精确原因：菜单项置灰时点击，用 toast 说明到底卡在哪一步（而不是笼统一句，
 * 否则用户会以为是 bug）。判定顺序与后端 res.action("rewind") 的暴露条件保持一致。 */
function rewindBlockReason() {
	if (view.rewind) return "回退表决进行中，不能发起新的回退"
	if (view.pact) return "协议结束表决进行中，不能发起回退"
	if (view.deal) return "有未成交的谈判交易，先处理交易"
	if ((view.rewindSnaps || []).length <= 1) return "至少要进行到第 2 回合才能回退（需要历史快照）"
	if (window.player !== view.active) return "需要轮到你行动才能发起回退"
	return "现在不能发起回退"
}
function syncRewindItem() {
	const li = ensureRewindItem()
	if (!li) return
	const a = (view && view.actions) || {}
	const okNow = a.rewind_propose !== undefined && window.player === view.active
	li.classList.toggle("disabled", !okNow)
	li.setAttribute("aria-disabled", okNow ? "false" : "true")
}

/* 顶栏按钮保活：平台会往 #toolbar 里插自己的图标按钮，若某次重渲染把它冲掉就补回来 */
function ensureVpBtn() {
	if (document.getElementById("vpBtn")) return
	const tb = document.getElementById("toolbar")
	if (!tb) return
	const b = document.createElement("button")
	b.id = "vpBtn"
	b.type = "button"
	b.title = "胜利点明细（对局计分表，点击开关）"
	b.setAttribute("aria-pressed", "false")
	b.innerHTML = '<img src="art/icons/vp.svg" alt="胜利点明细">'
	b.onclick = function () { toggleVpPanel() }
	tb.appendChild(b)
	syncVpBtn()
}

/* 顶栏按钮跟随面板开关：.on 为按下态，aria-pressed 供读屏/自动化判断 */
function syncVpBtn() {
	const b = document.getElementById("vpBtn")
	if (!b) return
	const on = !!vpEl
	b.classList.toggle("on", on)
	b.setAttribute("aria-pressed", on ? "true" : "false")
}

function renderVpPanel() {
	if (!vpEl) return
	if (typeof view === "undefined" || !view) return
	const rows = (view.scored || []).slice()
	rows.sort(function (a, b) { return b.total - a.total })
	if (!rows.length) {
		vpEl.innerHTML = '<div class="vp-head">胜利点明细</div><div class="vp-empty">尚无计分数据</div>'
		return
	}
	const prevScroll = vpEl.scrollTop || 0
	// 类别顺序以服务端 detail 为准（各行类别集合相同，取并集保险）
	const labels = []
	rows.forEach(function (r) {
		;(r.detail || []).forEach(function (x) { if (labels.indexOf(x.label) < 0) labels.push(x.label) })
	})
	// 名次（同分同名次）
	let prevTotal = null, prevRank = 0
	const ranks = {}
	rows.forEach(function (r, i) {
		if (prevTotal !== null && r.total === prevTotal) ranks[r.p] = prevRank
		else { prevRank = i + 1; ranks[r.p] = prevRank; prevTotal = r.total }
	})
	// v95：类别全保留（0 也显示——给玩家"分数由哪些类构成"的提示），
	// 紧凑化靠去掉顶部重复总分横排 + 面板宽度贴合国家数
	let h = '<div class="vp-head"><span>胜利点明细</span><span class="sp-sub">' +
		(view.state === "game_over" ? "终局正式计分" : "实时预估") +
		'</span><button class="vp-close" title="关闭">×</button></div>'
	// v95：取消顶部重复的总分横排（总分/名次并进列头），四国并排成列
	h += '<div class="vp-cols">'
	rows.forEach(function (r) {
		const c = natColor(r.p)
		const dm = {}
		;(r.detail || []).forEach(function (x) { dm[x.label] = x.vp })
		h += '<div class="vp-col" style="border-top-color:' + c + '">' +
			'<div class="vp-col-h"><span class="vp-dot" style="background:' + c + '"></span>' +
			escx(nat(r.p)) + '<i>' + (ranks[r.p] === 1 ? "领先" : "第 " + ranks[r.p] + " 名") + '</i>' +
			'<b>' + r.total + '</b></div>'
		labels.forEach(function (lb) {
			const sub = dm[lb] !== undefined ? dm[lb] : null
			const items = vpItems(lb, r.p)
			// 明细默认全部展开（点开面板即见全部分项）；面板已 max-height:94vh 可滚动，
			// 不再为"被最长列拽高"而折叠。用户点分类头可单独收起/展开。
			const open = !vpCollapsed[lb]
			h += '<div class="vp-cat' + (open ? " open" : "") + (items.length ? "" : " no-body") + '" data-cat="' + escx(lb) + '">' +
				'<div class="vp-cat-h"><span>' + escx(lb) + '</span>' +
				(items.length ? '<i class="vp-cat-n">' + items.length + " 项</i>" : "") +
				'<b>' + (sub === null ? "—" : vps(sub)) + '</b></div>'
			if (items.length) {
				h += '<div class="vp-cat-body">'
				items.forEach(function (it) {
					h += '<div class="vp-it' + (it.v === 0 ? " zero" : "") + '"><span title="' + escx(it.n) + '">' +
						escx(it.n) + '</span><b>' + vps(it.v) + '</b></div>'
				})
				h += "</div>"
			}
			h += "</div>"
		})
		h += "</div>"
	})
	h += "</div>"
	vpEl.innerHTML = h
	// v95：面板宽度贴合国家数与内容（桌面），3 国不再拉满 1000px；手机仍走 CSS 满宽
	vpEl.style.width = innerWidth <= 900 ? "" : Math.min(rows.length * 210 + 20, innerWidth - 14) + "px"
	// 分类点一下展开/收起（只切 class，不重渲染，免得丢滚动位置）
	vpEl.querySelectorAll(".vp-cat").forEach(function (n) {
		const head = n.querySelector(".vp-cat-h")
		if (!head || n.classList.contains("no-body")) return
		head.onclick = function () {
			const k = n.dataset.cat
			vpCollapsed[k] = !vpCollapsed[k]
			n.classList.toggle("open", !vpCollapsed[k])
		}
	})
	const cl = vpEl.querySelector(".vp-close")
	if (cl) cl.onclick = function () { vpEl.remove(); vpEl = null; syncVpBtn() }
	vpEl.scrollTop = prevScroll
}

/* ---------- §20.10 难度阶梯（官方单人局，localStorage 记录） ----------
 * 赢一局目标 +5；连败两次回落——20 分以上每次 −1，20 分及以下 −5（找不到平衡点就往下降）。
 * 目标分以当局实际 target 为准（创建时可设），阶梯只做记录与建议。 */
const LS_LADDER = "versailles1919/solo20ladder"
/* v1.0.5：renderEnd 每次 on_update 都会重跑（手机切前台还会主动跑一次），
 * 难度阶梯只能在一局结束时记一次账——用 key 缓存本局的结论文案；
 * 非 game_over 状态时清空（下一局开局必然经过非终局态，所以不会串局）。 */
let endLadderKey = null
let endLadderMsg = ""
/* 玩家主动关掉终局面板后，不要被下一次 on_update 强行弹回来 */
let endClosed = false
function soloLadderMemo(win, so) {
	const key = [win ? 1 : 0, so.target, so.vp, so.me, view.turn, (view.log || []).length].join("|")
	if (endLadderKey !== key) {
		endLadderKey = key
		endLadderMsg = soloLadderLine(win, so.target)
	}
	return endLadderMsg
}
function soloLadderLine(win, target) {
	let L = { level: 20, lossStreak: 0 }
	try { L = JSON.parse(window.localStorage.getItem(LS_LADDER)) || L } catch (e) { }
	let msg
	if (win) {
		L.level = target + 5
		L.lossStreak = 0
		msg = "§20.10 难度阶梯：胜利！下一局目标 " + L.level + " 分（赢一次 +5）"
	} else {
		L.lossStreak = (L.lossStreak || 0) + 1
		if (L.lossStreak >= 2) {
			L.level = target > 20 ? target - 1 : Math.max(5, target - 5)
			L.lossStreak = 0
			msg = "§20.10 难度阶梯：连败两次，下一局目标降为 " + L.level + " 分"
		} else {
			msg = "§20.10 难度阶梯：下一局目标仍为 " + target + " 分（再败一次降档）"
		}
	}
	try { window.localStorage.setItem(LS_LADDER, JSON.stringify(L)) } catch (e) { }
	return msg
}

function renderEnd() {
	const box = document.getElementById("endpanel")
	if (!box) return
	if (view.state !== "game_over") { box.hidden = true; endClosed = false; endLadderKey = null; return }
	if (endClosed) { box.hidden = true; return }
	box.hidden = false
	// §20.10 官方单人局：玩家 VP 对目标 + 三方势力值表 + 难度阶梯（localStorage）
	if (view.solo20) {
		const so = view.solo20
		const win = !!(so.final && so.final.win)
		let html = '<div class="ep-title">终局 · ' + escx(view.victory || "") + "</div>"
		html += '<div class="ep-sub">玩家 VP <b>' + so.vp + "</b> / 目标 " + so.target +
			"（开局执掌美国；议题被颠覆时改控势力值最低方，§20.9）</div>"
		if (view.scored) {
			html += '<table><tr><th>势力</th><th>控制议题</th><th>势力战略图标</th><th>势力值</th></tr>'
			view.scored.forEach(function (r, i) {
				const d = {}
				;(r.detail || []).forEach(function (x) { d[x.label] = x.vp })
				html += "<tr class=" + (r.p === so.me ? '"win"' : '""') + "><td>" + nat(r.p) +
					(r.p === so.me ? "（你终局执掌）" : "") + "</td><td>" + (d["控制议题"] || 0) +
					"</td><td>" + (d["势力战略图标"] || 0) + "</td><td><b>" + r.total + "</b></td></tr>"
			})
			html += "</table>"
		}
		html += '<div class="ep-sub">' + escx(soloLadderMemo(win, so)) + "</div>"
		html += '<div class="ep-x"><button title="关闭">×</button></div>'
		box.innerHTML = html
		box.querySelector(".ep-x button").onclick = function (e) { e.stopPropagation(); box.hidden = true; endClosed = true }
		box.onclick = function () { box.hidden = true; endClosed = true }
		try {
			if (typeof drag_element_with_mouse === "function") {
				drag_element_with_mouse(box, box.querySelector(".ep-title"))
			}
		} catch (e) { }
		return
	}
	let html = '<div class="ep-title">终局 · ' + escx(view.victory || "") + "</div>"
	if (view.scored) {
	html += '<table><tr><th>国家</th><th>议题</th><th>旗标</th><th>战略卡</th><th>幸福度</th><th>总分</th></tr>'
	view.scored.forEach(function (r, i) {
		const d = {}
		;(r.detail || []).forEach(function (x) { d[x.label] = x.vp })
		html += "<tr class=" + (i === 0 ? '"win"' : '""') + "><td>" + nat(r.p) + "</td><td>" + (d["控制议题"] || 0) +
			"</td><td>" + (d["旗标标记"] || 0) + "</td><td>" + (d["战略卡"] || 0) + "</td><td>" + (d["幸福度"] || 0) +
			"</td><td><b>" + r.total + "</b></td></tr>"
	})
	html += "</table>"
	}
	if (view.strategyPick) {
		const picks = Object.keys(view.strategyPick).map(function (p) {
			const s = stratDef(view.strategyPick[p])
			return nat(p) + "：" + (s ? s.zh : "")
		}).join("　")
		html += '<div class="ep-sub">' + escx(picks) + "</div>"
	}
	html += '<div class="ep-x"><button title="关闭">×</button></div>'
	box.innerHTML = html
	box.querySelector(".ep-x button").onclick = function (e) { e.stopPropagation(); box.hidden = true; endClosed = true }
	box.onclick = function () { box.hidden = true; endClosed = true }
	// 标题栏可拖动（PoG 对话框同款）
	try {
		if (typeof drag_element_with_mouse === "function") {
			drag_element_with_mouse(box, box.querySelector(".ep-title"))
		}
	} catch (e) { }
}

/* ---------- 战略卡选择面板 ---------- */
let spEl = null
/* 战略卡条件实时计分（镜像 rules.js cond_vp，用 view 公开数据估算）
 * who 省略时取当前决策者/行动者（战略卡面板用）；VP 明细面板逐个国家计算时显式传入 */
function condVP(c, who) {
	const p = who || view.decider || view.active
	let n = 0
	const settled = []
	for (const pl in (view.settled || {})) (view.settled[pl] || []).forEach(function (id) { settled.push(id) })
	const toks = []
	settled.forEach(function (id) { const it = view.issues[id]; if (it && it.strat) it.strat.forEach(function (s) { toks.push(s) }) })
	if (c.k === "per_token") { toks.forEach(function (s) { if (s.t === c.token) n += c.n }) } else if (c.k === "per_token_flag") {
		toks.forEach(function (s) { if (s.t === c.token && (!c.flag || s.n === c.flag)) n += c.n })
	} else if (c.k === "per_issue_region") {
		((view.settled || {})[p] || []).forEach(function (id) { const d = data.ISSUE_BY_ID[id]; if (d && d.region === c.region) n += c.n })
	} else if (c.k === "sign") {
		c.who.forEach(function (w) { const yes = (view.happy[w] || 0) >= 15; if (c.negate ? !yes : yes) n += c.n })
	} else if (c.k === "unrest_ge") {
		for (const rid in (view.regions || {})) if (view.regions[rid].unrest >= c.n) n += c.vp
	} else if (c.k === "unrest_le") {
		for (const rid in (view.regions || {})) if (view.regions[rid].unrest <= c.n) n += c.vp
	} else if (c.k === "per_military") {
		const m = view.mil[p]
		if (m) n += (m.avail + m.exh + Object.keys(m.dep).length) * c.n
	} else if (c.k === "regions_held") {
		const set = {}
		;((view.settled || {})[p] || []).forEach(function (id) { const d = data.ISSUE_BY_ID[id]; if (d) set[d.region] = 1 })
		const cnt = Object.keys(set).length
		n += c.table[Math.min(cnt, c.table.length - 1)] || 0
	}
	return n
}
function happyVpFor(p) {
	// 档位逻辑统一走 happyRankOf（同一套规则只留一份；归零惩罚 -5 在此叠加）
	return happyRankOf(p).pts + ((view.happy[p] || 0) === 0 ? -5 : 0)
}

function renderStratPick() {
	const acts = view.actions || {}
	const isPick = Array.isArray(acts.pick) && acts.pick.length &&
		acts.pick.every(function (id) { return !!stratDef(id) })
	if (!isPick) {
		if (spEl) { spEl.remove(); spEl = null }
		return
	}
	if (!spEl) {
		spEl = document.createElement("div")
		spEl.id = "sp_panel"
		spEl.className = "sp"
		spEl.innerHTML = '<div class="sp-head"></div><div class="sp-cards"></div>'
		document.body.appendChild(spEl)
		if (typeof drag_element_with_mouse === "function") {
			drag_element_with_mouse("#sp_panel", "#sp_panel .sp-head") // 面板可拖动（抓标题栏）
		}
	}
	const who = view.decider || view.active
	// 实时算分：每张卡按当前局面预估
	const totals = {}
	acts.pick.forEach(function (id) {
		const d = stratDef(id)
		let t = 0
		d.conds.forEach(function (c) { t += (c.k === "happy_x2" ? 0 : condVP(c)) })
		d.conds.forEach(function (c) { if (c.k === "happy_x2") t += happyVpFor(who) })
		totals[id] = t
	})
	spEl.querySelector(".sp-head").innerHTML = nat(who) + " 选择战略卡" +
		'　<span class="sp-sub">按议题星数从低到高依次选择；点击卡面确认；面板可拖动</span>' +
		'　<span class="sp-sub">按当前局面预估：' + acts.pick.map(function (id) {
			return escx(stratDef(id).zh) + " +" + totals[id]
		}).join(" / ") + "</span>"
	const box = spEl.querySelector(".sp-cards")
	const key = acts.pick.join(",")
	if (box.dataset.key === key) return
	box.dataset.key = key
	box.innerHTML = ""
	acts.pick.forEach(function (id) {
		const d = stratDef(id)
		const b = document.createElement("div")
		b.className = "sp-card"
		b.innerHTML = '<img src="' + data.cardImg("strat", id) + '" alt="">' +
			'<div class="sp-name">' + escx(d.zh) + '<span class="sp-vp">≈ +' + totals[id] + "</span></div>" +
			'<div class="sp-cond">' + d.conds.map(function (c) {
				const vp = c.k === "happy_x2" ? happyVpFor(who) : condVP(c)
				return escx(condText(c)) + '<b class="sp-now">当前 +' + vp + "</b>"
			}).join("；") + "</div>"
		b.onclick = function () { send_action("pick", id) }
		box.appendChild(b)
	})
}

/* ---------- 步骤 4 抽二选一面板（两张牌面朝上公开，规则书 4b） ---------- */
let twoEl = null
function renderAddTwoPanel() {
	const acts = view.actions || {}
	const isTwo = view.state === "add_issue_pick" && Array.isArray(acts.choose) && acts.choose.length &&
		acts.choose.every(function (id) { return !!issueDef(id) })
	if (!isTwo) {
		if (twoEl) { twoEl.remove(); twoEl = null }
		return
	}
	if (!twoEl) {
		twoEl = document.createElement("div")
		twoEl.className = "sp"
		twoEl.innerHTML = '<div class="sp-head"></div><div class="sp-cards"></div>'
		document.body.appendChild(twoEl)
	}
	const who = view.decider || view.active
	twoEl.querySelector(".sp-head").innerHTML = nat(who) + " 抽到两张新议题" +
		'　<span class="sp-sub">选 1 张面朝上进入等候室，另一张面朝上进入弃牌堆（规则书步骤 4b）</span>'
	const box = twoEl.querySelector(".sp-cards")
	const key = acts.choose.join(",")
	if (box.dataset.key === key) return
	box.dataset.key = key
	box.innerHTML = ""
	acts.choose.forEach(function (id) {
		const d = issueDef(id)
		const b = document.createElement("div")
		b.className = "sp-card"
		b.innerHTML = '<img src="' + data.cardImg("issue", id) + '" alt="">' +
			'<div class="sp-name">' + escx(d.zh) + "</div>" +
			'<div class="sp-cond">' + escx(regionName(d.region) + " · " + d.vp + " 星" + (d.noMil ? " · 禁止军事" : "")) + "</div>"
		b.onclick = function () { send_action("choose", id) }
		box.appendChild(b)
	})
}

/* ---------- 步骤 4 弃牌堆面板：顶 3 张卡面 + 取牌 + 抽 2 选 1（规则书 4a/4b） ---------- */
let discEl = null
function renderDiscardPanel() {
	const acts = view.actions || {}
	const on = view.state === "add_issue" && (acts.from_discard !== undefined || acts.draw_two !== undefined)
	if (!on) {
		if (discEl) { discEl.remove(); discEl = null }
		return
	}
	if (!discEl) {
		discEl = document.createElement("div")
		discEl.className = "sp"
		discEl.innerHTML = '<div class="sp-head"></div><div class="sp-cards"></div>'
		document.body.appendChild(discEl)
	}
	discEl.querySelector(".sp-head").innerHTML = "步骤 4：补充等候室议题" +
		'　<span class="sp-sub">弃牌堆随时可查看；取顶 1/2/3 张分别付 0/1/2 影响力（规则 4a），或抽 2 选 1（规则 4b）</span>'
	const box = discEl.querySelector(".sp-cards")
	const key = "d" + (view.discard || []).slice(0, 3).join(",") + "|" + (acts.draw_two !== undefined ? 1 : 0) + "|" + (acts.from_discard || []).join(",")
	if (box.dataset.key === key) return
	box.dataset.key = key
	box.innerHTML = ""
	;(view.discard || []).slice(0, 3).forEach(function (id, i) {
		const legal = acts.from_discard !== undefined && acts.from_discard.indexOf(i) >= 0
		const d = data.ISSUE_BY_ID[id]
		const b = document.createElement("div")
		b.className = "sp-card"
		b.innerHTML = '<img src="' + data.cardImg("issue", id) + '" alt="">' +
			'<div class="sp-name">' + escx(d.zh) + "</div>" +
			'<div class="sp-cond">' + (legal ? "取这张（付 " + i + " 影响力）" : "取需 " + i + " 影响力（不足）") + "</div>"
		if (legal) b.onclick = function () { guarded(function () { send_action("from_discard", i) }) }
		else b.style.opacity = ".55"
		box.appendChild(b)
	})
	if (acts.draw_two !== undefined) {
		const b = document.createElement("div")
		b.className = "sp-card"
		b.innerHTML = '<img src="art/back_issue.jpg" alt="">' +
			'<div class="sp-name">从牌库抽 2 选 1</div>' +
			'<div class="sp-cond">抽顶上两张（面朝上公开），选一张进等候室，另一张进弃牌堆</div>'
		b.onclick = function () { guarded(function () { send_action("draw_two") }) }
		box.appendChild(b)
	}
}

/* ---------- 菜单 ---------- */
let menuEl = null
function show_menu(ev, items) {
	hide_menu()
	if (!items.length) return
	menuEl = document.createElement("menu")
	menuEl.className = "popup"
	items.forEach(function (it) {
		const li = document.createElement("li")
		li.textContent = it.label
		li.onclick = function () { send_action(it.action, it.arg); hide_menu() }
		menuEl.appendChild(li)
	})
	document.body.appendChild(menuEl)
	const x = Math.max(5, Math.min(ev.clientX - menuEl.clientWidth / 2, innerWidth - menuEl.clientWidth - 5))
	const y = Math.max(5, Math.min(ev.clientY - 12, innerHeight - menuEl.clientHeight - 40))
	menuEl.style.left = x + "px"
	menuEl.style.top = y + "px"
}
function hide_menu() { if (menuEl) { menuEl.remove(); menuEl = null } }
document.addEventListener("click", function (e) { if (menuEl && !menuEl.contains(e.target)) hide_menu() })
document.addEventListener("keydown", function (e) {
	if (e.key === "Escape") { closePreview(); hide_menu() }
})

/* ---------- 国家配色：顶栏随自己的国家着色，侧栏高亮自己的座位 ---------- */
const SEAT_COLOR = { UK: "#b03a2e", FR: "#1d4e89", US: "#666666", IT: "#1e7a3c", JP: "#8a6a1d" }
/* hex → 混白粉彩（t = 白色占比，0=原色 1=纯白）。直接混白不经灰底，色相干净不发脏 */
function hexMix(hex, t) {
	const n = parseInt(hex.slice(1), 16)
	const m = function (v) { return Math.round(v + (255 - v) * t) }
	return "rgb(" + m((n >> 16) & 255) + "," + m((n >> 8) & 255) + "," + m(n & 255) + ")"
}
function applySeatColor() {
	const p = window.player
	const h = document.querySelector("header")
	if (h) {
		if (p && SEAT_COLOR[p]) {
			// 干净浅色调：上沿混白 42%、下沿混白 68%
			h.style.background = "linear-gradient(180deg," + hexMix(SEAT_COLOR[p], .42) + " 0%," + hexMix(SEAT_COLOR[p], .68) + " 100%)"
			h.style.borderBottom = "3px solid " + SEAT_COLOR[p]
			h.classList.add("seat")
		} else {
			h.style.background = ""
			h.style.borderBottom = ""
			h.classList.remove("seat")
		}
	}
	try {
		document.querySelectorAll("#roles .role.me").forEach(function (n) { n.classList.remove("me") })
		const mine = document.getElementById("role_" + p)
		if (mine) mine.classList.add("me")
	} catch (e) { }
}

/* ---------- 渲染入口 ---------- */
let lastState = ""
// v1.0.6：行动者也参与面板复位——回合交接前后 state 都是 "turn"，
// 只比 state 会让上个回合展开的「结算议题」/「谈判交易」面板带到下个自己的回合。
let lastActor = ""
/* 日志行国家色后处理：不依赖平台 on_log 钩子（RTT 真站可能没有该钩子），
 * 在 on_update 里直接扫描 #log 未染色行：回合开始整行国家色横条、回合结束国家色淡字 */
/* 日志卡名 → 点击预览（POG 式）：议题/事件中文名可点击打开卡面 */
const LOG_CARD_MAP = {}
/* 日志行内标记：卡名链接 + 国家名（国家色）+ 地区名（游戏内容色）。
 * 单次合并正则一遍过，避免二次 replace 把已生成的 span 再包一层
 * （战争赔款/国联投票权这类卡名里含地区名，曾会嵌套）。 */
const LOG_NAT_BY_ZH = {} // "英国" → "UK"
Object.keys(data.NATIONS).forEach(function (p) { LOG_NAT_BY_ZH[data.NATIONS[p].zh] = p })
const LOG_REGION_BY_ZH = {} // "欧洲" → region 对象（含 color）；特殊区域（国联/赔款/无）用中性褐
data.REGIONS.forEach(function (r) { LOG_REGION_BY_ZH[r.zh] = r })
;["国联", "赔款"].forEach(function (zh) { LOG_REGION_BY_ZH[zh] = { color: "#8a6a1d" } })
;(function () {
	const names = []
	// 同名卡可能跨类型撞名（如战略卡 S-2 与议题 C-2 都叫「战争赔款」），
	// 故 LOG_CARD_MAP 存成「同名 → 候选数组」，渲染时按行内语境消歧。
	function reg(zh, kind, id) {
		names.push(zh)
		;(LOG_CARD_MAP[zh] = LOG_CARD_MAP[zh] || []).push([kind, id])
	}
	Object.keys(data.ISSUE_BY_ID).forEach(function (id) { reg(data.ISSUE_BY_ID[id].zh, "issue", id) })
	Object.keys(data.EVENT_BY_ID).forEach(function (id) { reg(data.EVENT_BY_ID[id].zh, "event", id) })
	Object.keys(data.STRAT_BY_ID).forEach(function (id) { reg(data.STRAT_BY_ID[id].zh, "strat", id) })
	names.sort(function (a, b) { return b.length - a.length })
	window.__LOG_CARD_RE = names.length ? new RegExp(names.map(function (n) { return n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") }).join("|"), "g") : null
	// 合并正则：卡名 | 国家名 | 地区名（卡名最长优先，同位置按序匹配）
	const nats = Object.keys(LOG_NAT_BY_ZH).sort(function (a, b) { return b.length - a.length })
	const rgs = Object.keys(LOG_REGION_BY_ZH).sort(function (a, b) { return b.length - a.length })
	const parts = []
	if (names.length) parts.push("(" + names.map(function (n) { return n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") }).join("|") + ")")
	if (nats.length) parts.push("(" + nats.join("|") + ")")
	if (rgs.length) parts.push("(" + rgs.join("|") + ")")
	window.__LOG_MARK_RE = parts.length ? new RegExp(parts.join("|"), "g") : null
})()
function natColor(p) { return SEAT_COLOR[p] || (data.NATIONS[p] && data.NATIONS[p].color) || "#555" }
function bindLogCards() {
	const logEl = document.getElementById("log")
	if (!logEl || logEl.__cardBound) return
	logEl.__cardBound = 1
	logEl.addEventListener("click", function (e) {
		const t = e.target.closest(".logcard")
		if (t && t.dataset.id) openPreview(t.dataset.id)
	})
	logEl.addEventListener("mouseover", function (e) {
		const t = e.target.closest(".logcard")
		if (t && t.dataset.id) showLogCardTip(t)
	})
	logEl.addEventListener("mouseout", function (e) {
		const t = e.target.closest(".logcard")
		if (!t) return
		const to = e.relatedTarget
		if (!to || !to.closest || !to.closest(".logcard")) hideLogCardTip()
	})
}
let logCardTip = null
function cardImgSrc(kind, id) {
	return data.cardImg(kind, id)
}
function ensureLogCardTip() {
	if (logCardTip) return logCardTip
	logCardTip = document.createElement("div")
	logCardTip.id = "logcard_tip"
	logCardTip.className = "logcard-tip"
	logCardTip.style.display = "none"
	document.body.appendChild(logCardTip)
	return logCardTip
}
function showLogCardTip(target) {
	const id = target.dataset.id, kind = target.dataset.kind
	if (!id || !kind) return
	const tip = ensureLogCardTip()
	if (tip.dataset.cur !== kind + ":" + id) {
		tip.dataset.cur = kind + ":" + id
		tip.innerHTML = '<img class="lct-img" src="' + cardImgSrc(kind, id) + '" alt="">'
	}
	tip.style.display = "block"
	const r = target.getBoundingClientRect()
	const pad = 8
	const tw = tip.offsetWidth, th = tip.offsetHeight
	let x = r.right + pad
	if (x + tw > innerWidth - 4) x = r.left - tw - pad
	let y = r.top
	if (y + th > innerHeight - 4) y = Math.max(2, innerHeight - th - 4)
	tip.style.left = Math.max(2, x) + "px"
	tip.style.top = Math.max(2, y) + "px"
}
function hideLogCardTip() { if (logCardTip) logCardTip.style.display = "none" }
function styleLogLines() {
	const log = document.getElementById("log")
	if (!log) return
	const kids = log.children
	// 增量化（S3）：日志为追加型（平台只在 #log 末尾加新行），记游标只扫新增
	// 节点、跳过已样式化前缀；每次 on_update 不再全量重扫旧行。游标失效
	// （平台重建/截断日志、首节点不再是已样式化旧节点、子节点数缩水）时回退全扫，
	// dataset.styled 仍作兜底，保证不漏样式、行为与原版一致。
	let start = log._styleCursor | 0
	if (start > 0 && (kids.length < start || !kids[0] || !kids[0].dataset || !kids[0].dataset.styled)) start = 0
	for (let i = start; i < kids.length; i++) {
		const d = kids[i]
		if (d.dataset && d.dataset.styled) continue
		const text = d.textContent || ""
		let color = null
		if (/^第\s*\d+\s*回合/.test(text)) {
			for (const role in VN) {
				const zh = VN[role] && VN[role].zh
				if (zh && text.indexOf(zh) >= 0 && SEAT_COLOR[role]) { color = SEAT_COLOR[role]; break }
			}
			if (color) {
				d.style.background = color
				d.style.borderColor = color
				d.style.color = "#fff"
				d.style.padding = "1px 6px"
				d.style.borderLeft = "3px solid " + color
			}
		} else if (/^——/.test(text)) {
			for (const role in VN) {
				const zh = VN[role] && VN[role].zh
				if (zh && text.indexOf(zh) >= 0 && SEAT_COLOR[role]) { color = SEAT_COLOR[role]; break }
			}
			if (color) d.style.color = color
		}
		if (/^\*\*/.test(text)) d.classList.add("hl")
		// 卡名链接 + 国家名/地区名染色（单次合并正则，不在已生成的 span 上二次包裹）
		if (!d.dataset.linked && window.__LOG_MARK_RE) {
			const raw = d.textContent || ""
			window.__LOG_MARK_RE.lastIndex = 0
			if (window.__LOG_MARK_RE.test(raw)) {
				window.__LOG_MARK_RE.lastIndex = 0
				d.innerHTML = escx(raw).replace(window.__LOG_MARK_RE, function (m, card, nat, rg) {
					if (card) {
						const cands = LOG_CARD_MAP[m]
						if (!cands || !cands.length) return m
						// 同名撞车（战略卡 S-2 / 议题 C-2 都叫「战争赔款」）按行内语境消歧：
						// 含「战略」字样→战略卡，否则→议题/事件
						let c = cands[0]
						if (cands.length > 1) {
							const wantStrat = /战略/.test(raw)
							const hit = cands.filter(function (x) { return wantStrat ? x[0] === "strat" : x[0] !== "strat" })
							if (hit.length) c = hit[0]
						}
						return '<span class="logcard" data-kind="' + c[0] + '" data-id="' + c[1] + '">' + m + "</span>"
					}
					if (nat) return '<span class="log-nat" style="color:' + natColor(LOG_NAT_BY_ZH[m]) + '">' + m + "</span>"
					if (rg) {
						const g = LOG_REGION_BY_ZH[m]
						return g ? '<span class="log-rg" style="color:' + g.color + '">' + m + "</span>" : m
					}
					return m
				})
			}
			if (d.dataset) d.dataset.linked = "1"
		}
		if (d.dataset) d.dataset.styled = "1"
	}
	log._styleCursor = kids.length
}

/* 顶栏自适应：动作条为空（等待态，平台给我们加了 .hidden）时，把提示文本
 * 上移到第一行——否则"单行提示文本上面空一行"（用户 10-24 反馈，本地复现：
 * 等待态 header 80px 高、prompt 孤零零挂在 y51）。手机端 4 行布局同理上移。
 * 性能（v107）：值没变就不写。每次 on_update 都无条件写 gridRow/display 会把布局标脏，
 * 紧接着 placeToolbarMenu 的几何读就得强制重排——这一步本身只要 0.03ms，
 * 代价全在后一步的连带重排上。写过就记在 dataset 里，重复的回合直接 return。 */
function layoutHeader() {
	const bar = document.getElementById("actionbar")
	const pr = document.getElementById("prompt")
	if (!bar || !pr) return
	const empty = !bar.children.length
	const narrow = innerWidth <= 900
	const disp = empty ? "none" : ""
	const row = empty ? (narrow ? "2" : "1") : (narrow ? "4" : "2")
	if (bar.dataset.hdrDisp === disp && pr.dataset.hdrRow === row) return
	bar.dataset.hdrDisp = disp
	pr.dataset.hdrRow = row
	bar.style.display = disp
	pr.style.gridRow = row
	// 行数/显隐变了 → 顶栏高度大概率变，菜单定位缓存作废（本轮 on_update 会重新读一次）
	invalidateHeaderGeom()
}
window.addEventListener("resize", layoutHeader)

/* 结算议题展开列表：点空白处收起（v36 起只能选议题/切状态才收，用户 10-24 反馈）。
 * 判定用坐标而非 DOM closest——renderActions 重渲染后原点击目标已 detach，
 * closest 会失灵（顶栏布局同理）。 */
document.addEventListener("click", function (e) {
	if (!settleOpen) return
	const bar = document.getElementById("actionbar")
	if (bar) {
		const r = bar.getBoundingClientRect()
		if (e.clientX >= r.left - 6 && e.clientX <= r.right + 6 &&
			e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6) return
	}
	settleOpen = false
	renderActions()
})

/* 单人局：AI 补位国家在平台座位列表里没有位置，侧栏单独补一条状态带 */
function renderAiPanel() {
	const el = document.getElementById("aiPanel")
	if (!el) return
	const bots = (view && view.bots) || []
	if (!bots.length) { el.hidden = true; el.innerHTML = ""; return }
	el.hidden = false
	const vpMap = {}
	;(view.scored || []).forEach(function (r) { vpMap[r.p] = r.total })
	const rows = bots.map(function (p) {
		const nat = (window.data && data.NATIONS[p]) || { zh: p }
		const inf = (view.infl && view.infl[p]) || { avail: 0, exh: 0 }
		const mil = (view.mil && view.mil[p]) || null
		const h = (view.happy && view.happy[p] !== undefined) ? view.happy[p] : "—"
		const col = natColor(p)
		const vp = vpMap[p] !== undefined ? vpMap[p] : "—"
		const stats = ["幸福 " + h, "影响 " + (inf.avail || 0)]
		if (mil) {
			let n = (mil.avail || 0) + (mil.exh || 0)
			for (const r in (mil.dep || {})) if (mil.dep[r]) n++
			stats.push("军队 " + n)
		}
		return '<div class="ai-row" style="border-left-color:' + col + '">' +
			'<div class="ai-top"><span class="ai-nat" style="color:' + col + '">' + nat.zh + '</span>' +
			'<span class="ai-tag">AI</span><span class="ai-vp">VP ' + vp + '</span></div>' +
			'<div class="ai-stat">' + stats.join(" · ") + '</div></div>'
	}).join("")
	el.innerHTML = '<div class="ai-head">AI 补位 · 自动行动</div>' + rows
}

function on_update() {
	if (!view) return
	window.__view = view // 调试/自动化测试钩子（CDP 读取当前状态驱动）
	// S16 诊断（默认关）：手机上 `window.__v1919diag = true` 后复现「轮到没按钮」，
	// 把最近一条 on_update 的 gate 输入打出来，确认是 active≠player 还是 actions 为空导致动作条空白。
	if (window.__v1919diag) {
		const a = view.actions || {}
		console.log("[v1919-diag] on_update",
			"state=" + view.state,
			"active=" + view.active,
			"decider=" + view.decider,
			"player=" + window.player,
			"gate=" + (view.state === "turn" && isMyTurn()),
			"pol_place=" + ("pol_place" in a),
			"actKeys=" + Object.keys(a).join(","))
	}
	if (typeof refreshRefs === "function") refreshRefs() // 牌堆面板跟着状态刷新
	// 仅"我"是决策者时自动弹出卡面（其他人点桌面上的卡即可查看）
	// 覆盖两种入口：正常结算选项（settle_option）/ 起义后重新结算（uprising_option）
	const popSettle = view.state === "settle_option" && view.settle && view.settle.issue &&
		view.actions && view.actions.pick_option !== undefined && deciderIsMe()
	const popUpr = view.state === "uprising_option" && view.uprising && view.uprising.issue !== undefined &&
		view.actions && view.actions.pick !== undefined && deciderIsMe()
	if ((popSettle || popUpr) && lastState !== view.state) {
		const pid = popSettle ? view.settle.issue : view.uprising.issue
		setTimeout(function () { if (view.state === "settle_option" || view.state === "uprising_option") openPreview(pid) }, 160)
	}
	const actorNow = view.turnOwner || view.active || ""
	if (lastState !== view.state || lastActor !== actorNow) { settleOpen = false; dealOpen = false; rewindChoosing = false; moveSel = null; expanded = false } // 状态切换/换人时收开展开的面板（moveSel 残留会把上个状态的来源格带进新状态；expanded 残留会把下个状态铺成 40 项、并吞掉"点绿格部署"提示）
	// 手机端进入部署态：自动跳到区域轨道区（整盘缩放下绿格仅 ~11px，跳转+提示引导）
	if (lastState !== view.state && (view.state === "deploy_pick" || view.state === "pend_deploy") && innerWidth <= 900) {
		setTimeout(function () {
			// 精确对准第一个合法格（轨道区很高，按区块中心跳会把第一格甩出视口）
			const a = view.actions || {}
			const first = (a.deploy && a.deploy[0]) || (a.move && a.move[0])
			let done = false
			if (first && Board.LAYOUT) {
				const parts = String(first).split("|")
				const cells = Board.LAYOUT.region[parts[0]] && Board.LAYOUT.region[parts[0]].cells
				if (cells && cells[Number(parts[1]) - 1]) {
					const r = cells[Number(parts[1]) - 1]
					jumpTo(r[0] + r[2] / 2, r[1] + r[3] / 2)
					done = true
				}
			}
			if (!done) { const t = NAV_TARGETS.tracks; jumpTo(t.x, t.y) }
			toast(view.state === "pend_deploy"
				? "丘吉尔额外部署：点绿色格子部署，或点已部署军队所在格再点目标格移动（可双指放大棋盘）"
				: "点击区域轨道上的绿色格子部署军队（可双指放大棋盘）")
		}, 300)
	}
	lastState = view.state
	lastActor = view.turnOwner || view.active || ""
	// 调试用：?demo=strat 预览战略卡选择面板
	const dq = new URLSearchParams(location.search)
	if (dq.get("demo") === "strat" && window.data) {
		view.actions = view.actions || {}
		view.actions.pick = data.STRATEGIES.slice(0, 5).map(function (c) { return c.id })
	}
	// 调试/分享用：?card=A-1 直接打开该卡详情
	if (!window.__cvAuto) {
		window.__cvAuto = 1
		const q = new URLSearchParams(location.search)
		const cid = q.get("card")
		if (cid) setTimeout(function () { openPreview(cid) }, 120)
	}
	// 逐个渲染函数独立兜错：一个步骤抛异常不能拖垮后面的（线上实测过：
	// 前面某步 throws → styleLogLines/applySeatColor 被跳过 → 日志无国家色、卡名无链接）
	const steps = [Board.render, renderActions, layoutHeader, renderHud, renderStratPick,
		renderAddTwoPanel, renderDiscardPanel, orderRoleRows, renderRoleVP, renderAiPanel,
		ensureVpBtn, renderVpPanel, placeToolbarMenu, styleLogLines, applySeatColor, syncPactItem, syncRewindItem]
	let renderErr = null
	steps.forEach(function (fn) {
		try { fn(view) } catch (e) { renderErr = renderErr || e; console.error(e.stack || e) }
	})
	if (renderErr) document.title = "渲染错误: " + renderErr.message
}

/* ---------- 日志 ---------- */
function on_log(text, i) {
	try {
	const div = document.createElement("div")
	div.className = "logline"
	if (!Array.isArray(window.__logBuf)) window.__logBuf = []
	// v1.0.6：按行号对齐，别无条件 push——平台重连/重发会把整份日志再送一遍，
	// 旧版会让浮层里每行出现两次，再由 3000 封顶把开头真日志裁掉。
	// i 是"当前应渲染的行下标"（client.js 的 for 循环变量，与 game_log 下标一致）：
	//   i === 0  → 从头重发，整份重建
	//   i < 长度 → 覆写（undo 截短日志后重发也走这里）
	//   否则     → 追加
	if (typeof i === "number") {
		if (i === 0) window.__logBuf = []
		if (i < window.__logBuf.length) window.__logBuf[i] = text
		else window.__logBuf.push(text)
	} else {
		window.__logBuf.push(text)
	}
	// v1.0.5：封顶——长局只增不减，日志浮层每次全量重建成 innerHTML，越到后面越卡
	if (window.__logBuf.length > 3000) window.__logBuf.splice(0, window.__logBuf.length - 3000)
	if (/^\*\*/.test(text)) div.classList.add("hl")
	if (/^=====/.test(text)) div.classList.add("end")
	// 回合开始（"第 N 回合 · X 行动"）：POG 风格整行国家色横条
	if (/^第\s*\d+\s*回合/.test(text)) {
		div.classList.add("turnbar")
		for (const role in VN) {
			const zh = VN[role] && VN[role].zh
			if (zh && text.indexOf(zh) >= 0 && SEAT_COLOR[role]) {
				div.style.background = SEAT_COLOR[role]
				div.style.borderColor = SEAT_COLOR[role]
				break
			}
		}
	} else if (/^——/.test(text)) {
		// 回合结束行：国家色淡字
		div.classList.add("turn")
		for (const role in VN) {
			const zh = VN[role] && VN[role].zh
			if (zh && text.indexOf(zh) >= 0 && SEAT_COLOR[role]) {
				div.style.color = SEAT_COLOR[role]
				div.style.opacity = ".7"
				break
			}
		}
	}
	div.textContent = text
	return div
	} catch (e) {
		// 防御：无论如何不抛错，避免被平台 update_log 兜底成日志行污染对局
		const d = document.createElement("div")
		d.className = "logline"
		d.textContent = (typeof text === "string") ? text : ""
		return d
	}
}
function on_prompt(text) { return text ? escx(text) : "" }
function on_reply(q, params) { }

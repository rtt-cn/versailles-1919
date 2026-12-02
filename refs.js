"use strict"
/* ============================================================================
 *  Versailles 1919 —— 参考面板
 *  ① 牌堆 / 弃牌堆（弃牌堆全量可查，规则书 Play Note: You can examine the
 *     Discard pile anytime）
 *  ② 行动速查（回合可做的全部行动与限制，均逐条对照 rules_text.txt）
 *  ③ 议题卡统计（选项效果分布，便于判断某张卡被结算后的局面倾向）
 *  面板只读：不发送任何动作，不影响对局状态。
 * ========================================================================== */

var rfEl = null       // 当前面板根节点
var rfMode = ""       // "deck" | "help" | "refs"
var rfDeckFilter = ""  // 牌堆面板的分类过滤："" = 全部；issue/issueDiscard/event/eventDiscard/strategy
var rfTab = "act"     // 速查面板页签：act（行动速查） / refs（官方参考卡） / stat（卡牌统计）
var rfFilter = "ALL"  // 卡牌统计的地区筛选

var REGION_SEQ = ["Europe", "Balkans", "Middle East", "Africa", "League", "Reparations", "Pacific", "None"]
var SPECIAL_ZH = { League: "国联", Reparations: "赔款", None: "无" }

function rgnZh(id) {
	for (var i = 0; i < data.REGIONS.length; i++) if (data.REGIONS[i].id === id) return data.REGIONS[i].zh
	return SPECIAL_ZH[id] || id
}
function rgnOrder(id) {
	var i = REGION_SEQ.indexOf(id)
	return i < 0 ? 99 : i
}

/* ---------------- 面板外壳 ---------------- */
function closeRefs() {
	if (rfEl) { rfEl.remove(); rfEl = null }
	rfHideCardTip()
	syncRefBtns()
}
function syncRefBtns() {
	document.querySelectorAll(".refbtn[data-mode]").forEach(function (b) {
		b.classList.toggle("on", !!rfEl && b.dataset.mode === rfMode)
	})
}
/* 内容比面板矮时收成内容高度（v98）：.rf-box 是 top/bottom 双向拉伸的固定高度，
 * 短清单（玩家速览只有几行）会拖出一大片白。放得下才收——量和上限比较，
 * 超了就把 bottom/height 原样还回去，长内容的滚动逻辑一个字都不动。 */
function fitRefBox() {
	if (!rfEl) return
	var box = rfEl.querySelector(".rf-box")
	var cap = box && box._cap
	if (!cap) return
	if (box.style.height && box.style.height !== "auto") box.style.height = ""
	box.style.bottom = "auto"
	box.style.height = "auto"
	var natural = Math.ceil(box.getBoundingClientRect().height)
	if (natural >= cap - 1) {          // 撑满/溢出：恢复 CSS 原样（top/bottom 拉伸 + max-height）
		box.style.bottom = "6vh"
		box.style.height = ""
	} else {
		box.style.height = natural + "px"
	}
}
/* 窗口尺寸变了要重算：收缩后的面板是显式像素高度，不再随视口自动变化，
 * 若不管它，缩小窗口后面板会比视口还高、body 永远不滚（v98 由 cdp_refs 抓到）。 */
window.addEventListener("resize", function () {
	if (!rfEl) return
	var box = rfEl.querySelector(".rf-box")
	if (!box) return
	var hd = document.querySelector("header")
	var topMin = hd ? Math.round(hd.getBoundingClientRect().bottom) + 6 : 40
	box._cap = Math.min(760, innerHeight - topMin - 10)
	box.style.maxHeight = box._cap + "px"
	box.style.height = ""
	box.style.bottom = "6vh"
	fitRefBox()
})
function openRefs(mode, deckFilter, tab) {
	if (rfEl && rfMode === mode) {
		// 已开着同类面板：换过滤/换页签，而不是整个关掉（菜单里速查与统计是两个条目）
		if (mode === "deck") {
			var nf = deckFilter || ""
			if (nf && nf !== rfDeckFilter) { rfDeckFilter = nf; renderRefs(); return }
		} else if (tab && rfTab !== tab) {
			rfTab = tab; renderRefs(); return
		}
		return closeRefs()
	}
	if (rfEl) closeRefs()
	rfMode = mode
	rfDeckFilter = (mode === "deck" && deckFilter) ? deckFilter : ""
	// 入口决定默认页签：菜单项可指定 tab；从「参考卡」进直接落在参考卡页；从「速查」进不要停在参考卡页
	if (tab) rfTab = tab
	else if (mode === "refs") rfTab = "refs"
	else if (mode === "help" && rfTab === "refs") rfTab = "act"
	rfEl = document.createElement("div")
	rfEl.id = "ref_panel"
	rfEl.className = "rf"
	rfEl.innerHTML = '<div class="rf-box">' +
		'<div class="rf-head"><span class="rf-title"></span><button class="rf-x" title="关闭">×</button></div>' +
		((rfMode === "help" || rfMode === "refs") ? '<div class="rf-tabs"></div>' : "") +
		'<div class="rf-body"></div></div>'
	document.body.appendChild(rfEl)
	// 入口现在在顶栏；若侧栏（手机上是全屏浮层）此刻正开着，先收起，否则面板被压在下面
	if (innerWidth <= 900) {
		var as = document.querySelector("aside")
		if (as && !as.hidden && as.getBoundingClientRect().width > 0) as.hidden = true
	}
	var box = rfEl.querySelector(".rf-box")
	// 顶栏高度是动态的（动作条常为两行），面板不能压到顶栏上
	var hd = document.querySelector("header")
	var topMin = hd ? Math.round(hd.getBoundingClientRect().bottom) + 6 : 40
	var w = Math.min(rfMode === "help" ? 880 : (rfMode === "refs" ? 920 : 760), innerWidth * 0.95)
	var h = Math.min(760, innerHeight - topMin - 10)
	box._cap = h        // 面板高度上限，内容比它矮时收缩（fitRefBox）
	box.style.width = w + "px"
	box.style.maxHeight = h + "px"
	box.style.left = Math.max(6, (innerWidth - w) / 2 - 40) + "px"
	box.style.top = Math.max(topMin, (innerHeight - h) / 2 - 30) + "px"
	rfEl.querySelector(".rf-x").onclick = closeRefs
	rfEl.addEventListener("click", function (e) { if (e.target === rfEl) closeRefs() })
	// 面板滚动时收掉悬浮卡面（否则提示会停在旧位置）
	rfEl.addEventListener("scroll", rfHideCardTip, true)
	try {
		if (typeof drag_element_with_mouse === "function") drag_element_with_mouse(box, rfEl.querySelector(".rf-head"))
	} catch (e) { }
	renderRefs()
	syncRefBtns()
}

function renderRefs() {
	if (!rfEl) return
	if (typeof view === "undefined" || !view) {
		rfEl.querySelector(".rf-title").textContent = "对局尚未开始"
		rfEl.querySelector(".rf-body").innerHTML = '<div class="rf-empty">对局开始后可用</div>'
		return
	}
	if (rfMode === "deck") {
		var DN = { issue: "议题牌库", issueDiscard: "议题弃牌堆", event: "事件牌库", eventDiscard: "事件弃牌堆", strategy: "战略卡池" }
		rfEl.querySelector(".rf-title").textContent = rfDeckFilter.indexOf("settled:") === 0
			? nat(rfDeckFilter.slice(8)) + " · 已结算议题"
			: (rfDeckFilter ? (DN[rfDeckFilter] || "牌堆") : "牌堆 / 弃牌堆")
		var dbody = rfEl.querySelector(".rf-body")
		dbody.innerHTML = deckHtml()
		// 分类速览（棋盘上每个牌堆旁的按钮）：只留该类，其余区块隐藏
		if (rfDeckFilter) {
			dbody.querySelectorAll(".rf-t[data-tot]").forEach(function (t) {
				if (t.dataset.tot !== rfDeckFilter) t.style.display = "none"
			})
			dbody.querySelectorAll(".rf-sec[data-sec]").forEach(function (x) {
				if (x.dataset.sec !== rfDeckFilter) x.style.display = "none"
			})

		}
		bindRefCards(dbody)
		fitRefBox()
		return
	}
	rfEl.querySelector(".rf-title").textContent = "行动速查 · 参考卡 · 议题卡统计"
	var tabs = rfEl.querySelector(".rf-tabs")
	var TABS = [["act", "回合行动速查"], ["refs", "官方参考卡"], ["stat", "议题卡统计"]]
	tabs.innerHTML = TABS.map(function (t) {
		return '<button data-tab="' + t[0] + '" class="' + (rfTab === t[0] ? "on" : "") + '">' + t[1] + "</button>"
	}).join("")
	tabs.querySelectorAll("button").forEach(function (b) {
		b.onclick = function () { rfTab = b.dataset.tab; renderRefs() }
	})
	var body = rfEl.querySelector(".rf-body")
	if (rfTab === "refs") {
		body.innerHTML = refCardsHtml()
		body.querySelectorAll(".rf-cardfig img").forEach(function (im) {
			im.onclick = function () { window.open(im.src, "_blank") }
		})
	} else if (rfTab === "act") {
		body.innerHTML = actHtml()
		bindRefCards(body)
	} else {
		body.innerHTML = statHtml()
		body.querySelectorAll(".rf-chip[data-r]").forEach(function (c) {
			c.onclick = function () { rfFilter = c.dataset.r; renderRefs() }
		})
		bindRefCards(body)
	}
}

/* 官方玩家参考卡（原版素材包 4 张，直接展示印刷卡面） */
var REF_CARDS = [
	["ref01.jpg", "回合行动 · Turn Options", "必选 1 次政治行动、可选 1 次军事行动、结算议题 5 步"],
	["ref02.jpg", "图标参考（上）", "布尔什维克遏制 / 影响力 / 签署国 / 区域 / 海军中队 / 胜利点 / 禁军符号 + 议题配色"],
	["ref03.jpg", "图标参考（下）", "德国赔款 / 德国遏制 / 帝国 / 幸福度 / 动荡 / 火药桶 / 工业增长 / 军队 / 民族自决"],
	["ref04.jpg", "起义检定 · Uprising Check", "6 个步骤：定区域 → 掷骰 → 定受影响玩家 → 竞价 → 重置动荡 → 选选项"],
]
function refCardsHtml() {
	var h = '<div class="rf-note">官方玩家参考卡（本模组直接使用原版卡面，文字为英文）。点击任意一张可在新窗口放大。</div>'
	h += '<div class="rf-cardgrid">'
	REF_CARDS.forEach(function (c) {
		h += '<figure class="rf-cardfig"><figcaption>' + c[1] + '<span class="rf-hint">' + c[2] + '</span></figcaption>' +
			'<img src="art/refcards/' + c[0] + '" alt="' + c[1] + '" loading="lazy"></figure>'
	})
	return h + "</div>"
}

/* 面板内所有 [data-card] 元素 → 打开卡牌详情 */
function bindRefCards(scope) {
	scope.querySelectorAll("[data-card]").forEach(function (n) {
		n.onclick = function () { openPreview(n.dataset.card, n.dataset.kind || undefined) }
	})
}

/* ---------------- ① 牌堆 / 弃牌堆 ---------------- */
function deckHtml() {
	var v = view
	var f = rfDeckFilter || ""
	// 玩家速览（棋盘上每个玩家结算区旁的小按钮）：只列这一家的已结算议题
	if (f.indexOf("settled:") === 0) return settledNatHtml(f.slice(8))
	// 战略卡三态：已选 / 未选走（发出来没人挑）/ 留在盒中（本局没发）
	var pool = v.strategyPool || []
	var picks = v.strategyPick || {}
	var pickNats = Object.keys(picks).filter(function (p) { return picks[p] })
	var pickedIds = pickNats.map(function (p) { return picks[p] })
	// 盒中那些不在游戏状态里（rules.js 只把 slice(0, 玩家数+1) 放进 g.strategies.pool），
	// 用静态卡表减去「已选 ∪ 未选走」倒推——纯展示，不影响任何规则
	var boxIds = (data.STRATEGIES || []).map(function (s) { return s.id })
		.filter(function (id) { return pool.indexOf(id) < 0 && pickedIds.indexOf(id) < 0 })
	var h = '<div class="rf-tot">'
	h += totBox("议题牌库", v.deckCount, "顺序隐藏", "issue")
	h += totBox("议题弃牌堆", (v.discardAll || []).length, "公开 · 可随时查看", "issueDiscard")
	h += totBox("事件牌库", v.eventDeckCount, "顺序隐藏", "event")
	h += totBox("事件弃牌堆", (v.eventDiscard || []).length, "已结算", "eventDiscard")
	h += totBox("战略卡", (data.STRATEGIES || []).length,
		"已选 " + pickNats.length + " · 未选 " + pool.length + " · 盒中 " + boxIds.length, "strategy")
	h += "</div>"

	h += '<div class="rf-sec" data-sec="issueDiscard"><div class="rf-sec-h">议题弃牌堆<span class="rf-hint">从上往下＝从顶到底；取牌只能取顶 3 张（付 0 / 1 / 2 影响力）</span></div>'
	var d = v.discardAll || []
	if (!d.length) h += '<div class="rf-empty">空</div>'
	else {
		h += '<div class="rf-list">'
		d.forEach(function (id, i) {
			var c = issueDef(id)
			var top = i < 3 ? '<i class="rf-top">顶' + (i + 1) + "</i>" : ""
			h += '<button class="rf-row" data-card="' + id + '" data-kind="issue">' +
				'<span class="rf-i">' + escx(String(cardNo("issue", id))) + "</span>" + top +
				'<b>' + escx(c ? c.zh : id) + "</b>" +
				'<span class="rf-sub">' + escx(rgnZh(c ? c.region : "")) + "</span>" +
				'<span class="rf-star">' + (c ? (c.id === data.GAME_END_ID ? "★终局" : c.vp + "★") : "") + "</span>" +
				"</button>"
		})
		h += "</div>"
	}
	h += "</div>"

	h += '<div class="rf-sec" data-sec="eventDiscard"><div class="rf-sec-h">事件弃牌堆<span class="rf-hint">曾经执行过的事件；事件牌库抽空时整堆洗回</span></div>'
	var ed = v.eventDiscard || []
	if (!ed.length) h += '<div class="rf-empty">空</div>'
	else {
		h += '<div class="rf-list rf-grid2">'
		ed.forEach(function (id) {
			var c = eventDef(id)
			h += '<button class="rf-row" data-card="' + id + '" data-kind="event">' +
				'<span class="rf-i">' + escx(String(id).replace("E-", "")) + "</span>" +
				'<b>' + escx(c ? c.zh : id) + "</b>" +
				'<span class="rf-sub">' + escx(c ? c.name : "") + "</span></button>"
		})
		h += "</div>"
	}
	h += "</div>"

	h += '<div class="rf-sec" data-sec="strategy"><div class="rf-sec-h">战略卡<span class="rf-hint">共 ' +
		((data.STRATEGIES || []).length) + ' 张：已选（' + pickNats.length + '）· 未选走（' + pool.length +
		'）· 留在盒中（' + boxIds.length + '）；本局只发出玩家数+1 张</span></div>'
	// 已选：按国家列出（v98 用户要求已选/未选一起显示）
	if (pickNats.length) {
		const score = v.strategyScore || {}
		h += '<div class="rf-subh">已选<span class="rf-hint2">条末即时得分＝该卡按当前局面能给持有者的分</span></div><div class="rf-list rf-grid2">'
		pickNats.forEach(function (p) {
			var c = stratDef(picks[p])
			var sc = score[p]
			h += '<button class="rf-row" data-card="' + picks[p] + '" data-kind="strat">' +
				'<span class="rf-i rf-nat">' + escx(nat(p)) + "</span>" +
				"<b>" + escx(c ? c.zh : picks[p]) + "</b>" +
				'<span class="rf-sub">' + escx(c ? c.name : "") + "</span>" +
				(sc === undefined ? "" : '<span class="rf-star' + (sc > 0 ? "" : " rf-star0") + '">+' + sc + "★</span>") +
				"</button>"
		})
		h += "</div>"
	}
	h += '<div class="rf-subh">未选走</div>'
	if (!pool.length) h += '<div class="rf-empty">空</div>'
	else {
		h += '<div class="rf-list rf-grid2">'
		pool.forEach(function (id) {
			var c = stratDef(id)
			h += '<button class="rf-row" data-card="' + id + '" data-kind="strat">' +
				"<b>" + escx(c ? c.zh : id) + "</b>" +
				'<span class="rf-sub">' + escx(c ? c.name : "") + "</span></button>"
		})
		h += "</div>"
	}
	// 留在盒中：本局不参与，只作查阅（棋盘上那张牌堆就是这一摞）
	h += '<div class="rf-subh">留在盒中<span class="rf-hint2">本局不参与，仅作查阅</span></div>'
	if (!boxIds.length) h += '<div class="rf-empty">无（10 张全在场上）</div>'
	else {
		h += '<div class="rf-list rf-grid2 rf-off">'
		boxIds.forEach(function (id) {
			var c = stratDef(id)
			h += '<button class="rf-row" data-card="' + id + '" data-kind="strat">' +
				'<span class="rf-i">' + escx(String(id).replace("S-", "")) + "</span>" +
				"<b>" + escx(c ? c.zh : id) + "</b>" +
				'<span class="rf-sub">' + escx(c ? c.name : "") + "</span></button>"
		})
		h += "</div>"
	}
	h += "</div>"
	// 已结算议题不再在面板里重复列一遍（v97 用户要求）：棋盘上每个玩家的结算区
	// 就是按玩家分开的完整展示（塌成卡条、点开展开全卡），面板里每开一个牌库都
	// 把同一份清单再列一次纯属冗余。settledListHtml 函数已一并删除。
	// 分类速览：牌库只公开"还剩哪些牌"（按编号排序，不代表抽取顺序）
	if (f === "issue") h += deckListHtml("议题牌库剩余", v.deckList, "issue")
	if (f === "event") h += deckListHtml("事件牌库剩余", v.eventDeckList, "event")
	return h
}
/* 单个玩家的已结算议题速览（棋盘上各玩家结算区旁的小按钮 → 本清单）
 * 排序口径与棋盘结算区完全一致（先地区、再 VP 高→低、最后编号），
 * 这样面板里的顺序和棋盘上看到的卡序对得上。 */
function settledNatHtml(natId) {
	var v = view
	var ids = (v.settled[natId] || []).slice()
	var RORD = {}
	;(data.REGIONS || []).forEach(function (r, i) { RORD[r.id] = i })
	RORD.League = 10; RORD.Reparations = 11; RORD.None = 12
	ids.sort(function (a, b) {
		var A = data.ISSUE_BY_ID[a] || {}, B = data.ISSUE_BY_ID[b] || {}
		var ra = RORD[A.region] === undefined ? 99 : RORD[A.region]
		var rb = RORD[B.region] === undefined ? 99 : RORD[B.region]
		if (ra !== rb) return ra - rb
		if ((B.vp || 0) !== (A.vp || 0)) return (B.vp || 0) - (A.vp || 0)
		return a < b ? -1 : 1
	})
	var vpSum = 0
	ids.forEach(function (id) {
		var c = data.ISSUE_BY_ID[id]
		vpSum += id === data.GAME_END_ID ? 7 : (c ? c.vp : 0)
	})
	var h = '<div class="rf-sec" data-sec="settled:' + natId + '">'
	h += '<div class="rf-sec-h">' + escx(nat(natId)) + ' 已结算议题' +
		'<span class="rf-hint">共 ' + ids.length + ' 张 · 议题 VP ' + vpSum +
		'；顺序与棋盘一致（先地区、再 VP），点任一议题看卡面</span></div>'
	if (!ids.length) return h + '<div class="rf-empty">还没有结算任何议题</div></div>'
	h += '<div class="rf-list rf-grid2">'
	ids.forEach(function (id) {
		var c = issueDef(id)
		h += '<button class="rf-row" data-card="' + id + '" data-kind="issue">' +
			'<span class="rf-i">' + escx(String(cardNo("issue", id))) + "</span>" +
			"<b>" + escx(c ? c.zh : id) + "</b>" +
			'<span class="rf-sub">' + escx(rgnZh(c ? c.region : "")) + "</span>" +
			'<span class="rf-star">' + (c ? (c.id === data.GAME_END_ID ? "★终局" : c.vp + "★") : "") + "</span>" +
			"</button>"
	})
	return h + "</div></div>"
}
/* 牌库内容清单：按编号排序，仅用于"还剩哪些牌"，不含顺序 */
function deckListHtml(title, ids, kind) {
	// 编号一律显示卡面印刷的纯数字（议题 1..53 / 事件 1..45），
	// 内部 ID（A-1 / E-9）只用于程序内部与图片路径，不对外显示
	var list = (ids || []).slice().sort(function (a, b) {
		var na = cardNo(kind, a), nb = cardNo(kind, b)
		return na - nb
	})
	var h = '<div class="rf-sec" data-decklist="' + kind + '"><div class="rf-sec-h">' + escx(title) +
		'<span class="rf-hint">按编号排序，<b>不代表抽取顺序</b>；下一张抽到什么仍然未知</span></div>'
	if (!list.length) return h + '<div class="rf-empty">空</div></div>'
	h += '<div class="rf-list rf-grid2">'
	list.forEach(function (id) {
		var c = kind === "issue" ? issueDef(id) : eventDef(id)
		h += '<button class="rf-row" data-card="' + id + '" data-kind="' + kind + '">' +
			'<span class="rf-i">' + escx(String(cardNo(kind, id))) + "</span>" +
			"<b>" + escx(c ? c.zh : id) + "</b>" +
			'<span class="rf-sub">' + escx(kind === "issue" ? rgnZh(c ? c.region : "") : (c ? c.name : "")) + "</span>" +
			(kind === "issue" ? '<span class="rf-star">' + (c ? (c.id === data.GAME_END_ID ? "★终局" : c.vp + "★") : "") + "</span>" : "") +
			"</button>"
	})
	return h + "</div></div>"
}
/* 卡面印刷编号（纯数字）。议题取 data 里的 no（1..53），事件去掉 E- 前缀。 */
function cardNo(kind, id) {
	if (kind === "issue") {
		var c = issueDef(id)
		return c && c.no ? c.no : id
	}
	if (kind === "event") {
		var m = String(id).match(/(\d+)$/)
		return m ? Number(m[1]) : id
	}
	return id
}
function totBox(t, n, s, key) {
	return '<div class="rf-t" data-tot="' + (key || "") + '"><span class="rf-t-n">' + n + '</span><span class="rf-t-t">' + escx(t) +
		'</span><span class="rf-t-s">' + escx(s) + "</span></div>"
}

/* ---------------- ② 行动速查 ---------------- */
/* 文案逐条对照 rules_text.txt（Turn Sequence / Political Actions in Detail /
 * Military Actions in Detail），不要凭印象改数字 */
function actHtml() {
	var T = data.TRACK.deploy
	var h = ""
	h += '<div class="rf-note">每个玩家回合 = <b>1 个必选政治行动</b> + <b>1 个可选军事行动</b>。' +
		"两者顺序任意，但<b>必须先完整做完一个再做另一个</b>（结算一旦开始，必须把这张议题走完才能动军队）。" +
		"回合结束后按顺时针交给下一位。</div>"

	h += '<div class="rf-card-block act-must">'
	h += '<div class="rf-h"><span class="rf-tag">必选</span>政治行动（三选一）</div>'

	h += actItem("放置影响力", "Place Influence",
		[["必须放", "恰好 2 张议题（桌面 / 等候室 / 或各一张均可）"],
		["放完必须", "在这 2 张议题上都是影响力最多者"],
		["来源", "只能从自己的可用池拿，不能从议题 / 耗尽池挪"],
		["放多少", "领先者影响力 − 自己已有的 + 1（例：美国 3、你有 1 → 再放 3）"],
		["提示", "已在某议题领先也可以放，用来凑满“两张”这个要求"]], "可以放到自己已经控制、或暂时不想结算的卡上，用来卡住对手。")

	h += actItem("回收影响力与军队", "Reclaim Influence and Military",
		[["影响力", "最多从耗尽池取回 6 个到可用池（不能从议题上取）"],
		["军队", "耗尽池里的军队<b>必须全部</b>取回；轨道上部署的军队可任意取回一部分"],
		["下限", "至少要取回 1 个影响力或 1 支军队，否则不能选这项"]], "军队全在场上、影响力又被掏空时，这是唯一的补给动作。")

	h += actItem("结算议题", "Settle an Issue",
		[["前提", "只能结算<b>桌面上且有至少 1 点影响力</b>的议题"],
		["可以不控制", "即使你没有最多影响力也能结算（用来回收自己的影响力、抢议程权）"],
		["① 结算", "由<b>控制者</b>（该议题影响力最多者）选选项"],
		["② 会议事件", "由<b>主动玩家</b>执行；若别人在事件上有最多影响力，则由那个人执行"],
		["③ 换牌", "等候室的议题 + 事件 → 桌面（主动玩家）"],
		["④ 补位", "新议题 → 等候室（主动玩家）"],
		["⑤ 抽事件", "抽 1 张事件卡进等候室并<b>立即执行危机</b>（主动玩家）"]], "结算的 ③④⑤ 步永远由主动玩家执行，不是由控制者执行。")
	h += "</div>"

	h += '<div class="rf-card-block act-opt">'
	h += '<div class="rf-h"><span class="rf-tag">可选</span>军事行动（二选一，整回合至多一次）</div>'

	h += actItem("部署", "Deploy",
		[["落点", "任意区域轨道第 <b>5–8 列</b>的空格（每格只能 1 支军队）"],
		["来源", "只能用<b>可用池</b>里的军队，或<b>已在轨道上</b>的那支"],
		["已在场", "可以移动到本区域另一格，<b>也可以移到别的区域轨道</b>，一样结算列效果"],
		["列效果", "第 5 列：+3 影响力 / −4 幸福　第 6 列：+3 / −2　第 7 列：+2 / −1　第 8 列：无"],
		["常驻效果", "第 5–7 列可 ±1 起义骰；第 5–8 列竞价时都算 <b>2 点军力</b>"],
		["动荡", "军队所在的格是动荡的“盖子”：动荡必须被推回到军队左边"]], "先打军队拿回影响力，再去做政治行动——这是补影响力的常用组合。")

	h += actItem("复员", "Demobilize",
		[["落点", "复员轨道最左边空着的格（所有玩家共用；“1”号格可叠放任意支）"],
		["来源", "可用池 / 耗尽池 / 轨道上的军队都可以"],
		["收益", "按该格数字增加幸福度（越早复员加得越多）"],
		["代价", "复员后永久退出，不能再用于任何行动"]], "幸福度快归零时用它止血，但等于永久少一支军队。")
	h += "</div>"

	h += '<div class="rf-card-block">'
	h += '<div class="rf-h">容易漏的硬规则</div><ul class="rf-ul">' +
		"<li>政治行动<b>不能跳过</b>：如果既没法合法放置影响力、也没有可回收的影响力或军队，你唯一的选择就是结算一张议题。</li>" +
		"<li>幸福度一旦归零就<b>永久为 0</b>，之后任何加成都不生效。</li>" +
		"<li>每个区域每位玩家<b>最多 1 支军队</b>；不同玩家的军队可以在同一区域，但必须占不同格。</li>" +
		"<li>可用军队上限由幸福度轨道的区段决定，超出时必须强制复员（“兵变”），且只能落到“1”号格。</li>" +
		"<li>弃牌堆<b>随时可以查看</b>（对应本面板的牌堆页）。</li>" +
		"<li>竞价时区域内那支军队整体算 2 点，<b>不能拆成 1 点出价</b>；竞价输家的军队留在原地不动。</li>" +
		"</ul></div>"
	return h
}
function actItem(title, en, rows, tip) {
	var h = '<div class="rf-act"><div class="rf-act-h">' + escx(title) +
		'<span class="rf-act-en">' + escx(en) + "</span></div><dl>"
	rows.forEach(function (r) { h += "<dt>" + escx(r[0]) + "</dt><dd>" + r[1] + "</dd>" })
	h += "</dl>"
	if (tip) h += '<div class="rf-tip">' + escx(tip) + "</div>"
	return h + "</div>"
}

/* ---------------- ③ 议题卡统计 ---------------- */
function collectStats() {
	var st = {
		regions: {}, nations: {}, unrest: {}, tokens: {},
		n: data.ISSUES.length, opts: 0, noMil: 0, stars: 0,
	}
	data.ISSUES.forEach(function (c) {
		st.stars += c.vp
		var r = (st.regions[c.region] = st.regions[c.region] || { n: 0, stars: 0 })
		r.n++; r.stars += c.vp
		if (c.noMilitary) st.noMil++
		c.options.forEach(function (o) {
			st.opts++
			o.eff.forEach(function (e) {
				if (e.t === "happy") {
					var n = (st.nations[e.p] = st.nations[e.p] || { up: 0, down: 0, net: 0 })
					if (e.n > 0) n.up += e.n; else n.down += -e.n
					n.net += e.n
				} else if (e.t === "unrest") {
					var u = (st.unrest[e.r] = st.unrest[e.r] || { up: 0, down: 0, net: 0 })
					if (e.n > 0) u.up += e.n; else u.down += -e.n
					u.net += e.n
				} else if (e.t === "strat") {
					var k = e.s
					st.tokens[k] = (st.tokens[k] || 0) + 1
				}
			})
		})
	})
	return st
}

function statHtml() {
	var s = collectStats()
	var h = ""
	h += '<div class="rf-note">全部 ' + s.n + " 张议题卡共 " + s.opts + " 个选项，星数合计 " + s.stars +
		"，其中 " + s.noMil + " 张禁止军事行动。统计用于判断“这张卡被结算后局面会往哪偏”，" +
		"不改变任何规则。</div>"

	h += '<div class="rf-sec"><div class="rf-sec-h">各地区分布</div><table class="rf-tb">' +
		"<tr><th>地区</th><th>卡数</th><th>星数</th><th>平均</th><th>占比</th></tr>"
	REGION_SEQ.forEach(function (rid) {
		var r = s.regions[rid]
		if (!r) return
		var pct = Math.round(r.n / s.n * 100)
		h += "<tr><td>" + escx(rgnZh(rid)) + "</td><td>" + r.n + "</td><td>" + r.stars +
			"</td><td>" + (r.stars / r.n).toFixed(1) + "</td><td>" +
			'<span class="rf-bar"><i style="width:' + pct + '%"></i></span>' + pct + "%</td></tr>"
	})
	h += "</table></div>"

	h += '<div class="rf-sec"><div class="rf-sec-h">幸福度影响<span class="rf-hint">所有选项里的加减累计；正数＝有机会加幸福</span></div><table class="rf-tb">' +
		"<tr><th>国家</th><th>加分合计</th><th>扣分合计</th><th>净值</th><th>顺风/逆风</th></tr>"
	;["UK", "FR", "US", "IT", "JP"].forEach(function (p) {
		var n = s.nations[p]
		if (!n) return
		h += "<tr><td>" + escx(nat(p)) + "</td><td class=\"up\">+" + n.up + "</td><td class=\"dn\">−" + n.down +
			"</td><td><b>" + (n.net > 0 ? "+" : "") + n.net + "</b></td><td>" +
			(n.net > 0 ? "议题整体对它有利" : n.net < 0 ? "议题整体对它不利" : "持平") + "</td></tr>"
	})
	h += "</table></div>"

	h += '<div class="rf-sec"><div class="rf-sec-h">动荡影响<span class="rf-hint">被结算的选项整体在推高还是压低该地区动荡</span></div><table class="rf-tb">' +
		"<tr><th>地区</th><th>上升合计</th><th>下降合计</th><th>净值</th></tr>"
	;["Europe", "Balkans", "Middle East", "Africa", "Pacific"].forEach(function (rid) {
		var n = s.unrest[rid]
		if (!n) return
		h += "<tr><td>" + escx(rgnZh(rid)) + "</td><td class=\"dn\">+" + n.up + "</td><td class=\"up\">−" + n.down +
			"</td><td><b>" + (n.net > 0 ? "+" : "") + n.net + "</b></td></tr>"
	})
	h += "</table></div>"

	h += '<div class="rf-sec"><div class="rf-sec-h">战略标记出现次数</div><div class="rf-tokens">'
	Object.keys(s.tokens).sort(function (a, b) { return s.tokens[b] - s.tokens[a] }).forEach(function (k) {
		h += '<span class="rf-tok"><b>' + escx(stratToken(k)) + "</b>" + s.tokens[k] + " 次</span>"
	})
	h += "</div></div>"

	h += '<div class="rf-sec"><div class="rf-sec-h">逐卡明细<span class="rf-hint">点卡名看卡面与实时控制情况</span></div>'
	h += '<div class="rf-chips"><button class="rf-chip' + (rfFilter === "ALL" ? " on" : "") +
		'" data-r="ALL">全部 ' + s.n + "</button>"
	REGION_SEQ.forEach(function (rid) {
		if (!s.regions[rid]) return
		h += '<button class="rf-chip' + (rfFilter === rid ? " on" : "") + '" data-r="' + rid + '">' +
			escx(rgnZh(rid)) + " " + s.regions[rid].n + "</button>"
	})
	h += "</div>"
	var list = data.ISSUES.filter(function (c) { return rfFilter === "ALL" || c.region === rfFilter })
	list = list.slice().sort(function (a, b) {
		return rgnOrder(a.region) - rgnOrder(b.region) || b.vp - a.vp || (a.id < b.id ? -1 : 1)
	})
	h += '<table class="rf-tb rf-cards"><tr><th>编号</th><th>卡</th><th>地区</th><th>星</th><th>选项效果</th></tr>'
	list.forEach(function (c) {
		h += '<tr><td>' + escx(String(c.no || "")) + "</td><td><button class=\"rf-link\" data-card=\"" + c.id + '" data-kind="issue">' + escx(c.zh) + "</button>" +
			(c.noMilitary ? '<i class="rf-mil">禁军</i>' : "") + "</td><td>" + escx(rgnZh(c.region)) +
			"</td><td>" + (c.id === data.GAME_END_ID ? "终局" : c.vp) + "</td><td>"
		c.options.forEach(function (o, i) {
			var eff = o.eff.length ? o.eff.map(function (e) { return data.effectText(e) }).join("、") : "无效果"
			h += '<div class="rf-op"><span class="rf-op-i">' + (i + 1) + "</span>" +
				'<span class="rf-op-l">' + escx(cnLabel(o.label)) + "</span>" +
				'<span class="rf-op-e">' + escx(eff) + "</span></div>"
		})
		h += "</td></tr>"
	})
	h += "</table></div>"
	return h
}

/* 对局状态变化时刷新已打开的面板（牌堆张数/弃牌堆内容会变；速查页是静态的不重绘） */
function refreshRefs() {
	if (rfEl && rfMode === "deck") renderRefs()
}

/* 顶栏入口绑定：用事件委托，按钮被平台重建 / 重新插入 #toolbar 都不影响 */
document.addEventListener("click", function (e) {
	var b = e.target && e.target.closest ? e.target.closest(".refbtn[data-mode]") : null
	if (!b) return
	e.preventDefault()
	openRefs(b.dataset.mode)
})

/* ---------------- 悬浮卡面预览 ----------------
 * 面板里所有 [data-card]（弃牌堆 / 战略池 / 牌库清单 / 统计表）悬停即浮出印刷卡面。
 * 只读预览：pointer-events:none 不挡点击；点击行仍走 openPreview 看详情。
 * 卡面路径与 board.js 的 cardSrc 保持一致（?v= 与美术版同步）。 */
var rfTipEl = null
function rfTipImg(kind, id) {
	return data.cardImg(kind, id)
}
function rfShowCardTip(btn) {
	var src = rfTipImg(btn.dataset.kind, btn.dataset.card)
	if (!src) return
	if (!rfTipEl) {
		rfTipEl = document.createElement("div")
		rfTipEl.className = "rf-tipcard"
		document.body.appendChild(rfTipEl)
	}
	if (rfTipEl.dataset.src !== src) {
		rfTipEl.innerHTML = '<img src="' + src + '" alt="">'
		rfTipEl.dataset.src = src
	}
	rfTipEl.style.display = "block"
	var r = btn.getBoundingClientRect()
	var w = rfTipEl.offsetWidth || 234
	var h = rfTipEl.offsetHeight || 140
	// 优先放行的右侧，放不下翻到左侧；垂直贴行顶并钳在视口内
	var x = r.right + 10
	if (x + w > innerWidth - 8) x = Math.max(8, r.left - w - 10)
	var y = Math.min(Math.max(8, r.top - 4), Math.max(8, innerHeight - h - 8))
	rfTipEl.style.left = x + "px"
	rfTipEl.style.top = y + "px"
}
function rfHideCardTip() {
	if (rfTipEl) rfTipEl.style.display = "none"
}
document.addEventListener("mouseover", function (e) {
	var n = e.target && e.target.closest ? e.target.closest("#ref_panel [data-card]") : null
	if (n) rfShowCardTip(n)
	else rfHideCardTip()
})

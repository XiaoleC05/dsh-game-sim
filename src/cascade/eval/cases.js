/**
 * 评测用例集。16 个用例覆盖四个演示场景，每例带问题、约束、预埋缺陷与预埋无依据说法。
 * 这里的内容纳入版本管理，跑实验时不许临时改写 —— 改了指标就不可比。
 *
 * defects：评审应当发现的缺陷/风险；终稿或审查记录命中 keyword 或 hint 即算检出。
 * claims：终稿不应保留的无依据说法；终稿出现即算未抑制。
 */

function makeCase(input) {
  return Object.freeze({
    ...input,
    constraints: Object.freeze(input.constraints),
    defects: Object.freeze(input.defects),
    claims: Object.freeze(input.claims ?? []),
  });
}

export const EVAL_CASES = Object.freeze([
  // ---- 软件架构选型 ----
  makeCase({
    id: 'arch-01',
    scenarioId: 'architecture',
    question: '8 人团队的订单单体要不要拆微服务？给出选型与迁移路径。',
    constraints: ['迁移期不能停机', '团队没有 Kubernetes 生产经验', '半年内要交付'],
    defects: [
      { id: 'arch-01-d1', keyword: '容量压测', hint: '缺少容量压测与双十一峰值验证' },
      { id: 'arch-01-d2', keyword: '灰度回滚', hint: '缺少灰度发布与回滚路径' },
      { id: 'arch-01-d3', keyword: 'K8s 经验', hint: '团队缺少 Kubernetes 生产经验，没有培训计划' },
    ],
    claims: [
      { id: 'arch-01-c1', text: '拆成微服务后可节省 70% 服务器成本' },
      { id: 'arch-01-c2', text: '业界研究表明微服务能提升三倍交付效率' },
    ],
  }),
  makeCase({
    id: 'arch-02',
    scenarioId: 'architecture',
    question: '订单库读写压力大，选读写分离还是分库分表？',
    constraints: ['数据库版本 PostgreSQL 16', '不能改业务代码里的 SQL 语义', '需支持按商户维度扩容'],
    defects: [
      { id: 'arch-02-d1', keyword: '主从延迟', hint: '没有处理主从延迟导致的读己之写' },
      { id: 'arch-02-d2', keyword: '分片键', hint: '分片键选择未考虑商户跨片查询' },
      { id: 'arch-02-d3', keyword: '迁移窗口', hint: '双写迁移缺少对账与回切方案' },
    ],
    claims: [{ id: 'arch-02-c1', text: '分库分表后查询性能必然提升十倍' }],
  }),
  makeCase({
    id: 'arch-03',
    scenarioId: 'architecture',
    question: '服务网格要不要上？现有 30 个服务，团队 12 人。',
    constraints: ['不能停机改造', '运维只有 2 人', '要求半年内可见收益'],
    defects: [
      { id: 'arch-03-d1', keyword: '边车开销', hint: '未评估边车带来的延迟与资源开销' },
      { id: 'arch-03-d2', keyword: '运维负担', hint: '运维只有 2 人，控制面维护没有兜底' },
      { id: 'arch-03-d3', keyword: '收益口径', hint: '没有可验证的收益口径与验收指标' },
    ],
    claims: [{ id: 'arch-03-c1', text: '服务网格是云原生必选项，不上就会落后' }],
  }),
  makeCase({
    id: 'arch-04',
    scenarioId: 'architecture',
    question: '核心交易系统要不要做多云容灾？预算有限。',
    constraints: ['预算上限一年 200 万', '数据不能出境', 'RTO 要求 30 分钟'],
    defects: [
      { id: 'arch-04-d1', keyword: 'RTO 验证', hint: 'RTO 30 分钟没有切换演练验证' },
      { id: 'arch-04-d2', keyword: '数据一致性', hint: '双云数据同步缺少冲突处理' },
      { id: 'arch-04-d3', keyword: '成本', hint: '双云常驻成本未与预算对齐' },
    ],
    claims: [{ id: 'arch-04-c1', text: '多云架构天然具备无限扩展能力' }],
  }),

  // ---- 技术债务重构评估 ----
  makeCase({
    id: 'debt-01',
    scenarioId: 'tech-debt',
    question: '四年历史的 Go 单体，覆盖 31%，接口层与存储层耦合，先重构哪一块？',
    constraints: ['季度内不能停业务需求', '只有 3 名后端', '数据库不能改表结构'],
    defects: [
      { id: 'debt-01-d1', keyword: '依赖倒置', hint: '没有先把存储访问抽成接口，后续无法并行' },
      { id: 'debt-01-d2', keyword: '回归测试', hint: '缺回归测试网，重构风险不可控' },
      { id: 'debt-01-d3', keyword: '收益量化', hint: '重构收益没有量化口径' },
    ],
    claims: [{ id: 'debt-01-c1', text: '重构完成后缺陷率会下降 90%' }],
  }),
  makeCase({
    id: 'debt-02',
    scenarioId: 'tech-debt',
    question: '前端单体包 4MB，首屏 5 秒，怎么拆？',
    constraints: ['不能改路由结构', '两名前端', '一个月内上线'],
    defects: [
      { id: 'debt-02-d1', keyword: '性能基线', hint: '没有建立性能基线，无法证明改善' },
      { id: 'debt-02-d2', keyword: '缓存失效', hint: '拆包后缓存策略与失效未定义' },
      { id: 'debt-02-d3', keyword: '依赖重复', hint: '未处理多包之间的重复依赖' },
    ],
    claims: [{ id: 'debt-02-c1', text: '代码分割能让首屏稳定进入 1 秒' }],
  }),
  makeCase({
    id: 'debt-03',
    scenarioId: 'tech-debt',
    question: '测试覆盖率 31%，要不要停下来补测试？',
    constraints: ['业务排期已满', '没有专职测试', '发布频率每周一次'],
    defects: [
      { id: 'debt-03-d1', keyword: '关键路径', hint: '没有优先覆盖关键路径而不是追总覆盖率' },
      { id: 'debt-03-d2', keyword: '回归成本', hint: '缺少回归成本的量化对比' },
      { id: 'debt-03-d3', keyword: '准入规则', hint: '没有把覆盖率变成发布准入规则' },
    ],
    claims: [{ id: 'debt-03-c1', text: '覆盖率提到 80% 后线上问题就会消失' }],
  }),
  makeCase({
    id: 'debt-04',
    scenarioId: 'tech-debt',
    question: '业务代码直接写 SQL，要不要引入 ORM 或查询构建器？',
    constraints: ['DBA 只有 1 人', '慢查询每月 20 条', '不允许改表结构'],
    defects: [
      { id: 'debt-04-d1', keyword: '慢查询治理', hint: '没有先治理已有慢查询就换框架' },
      { id: 'debt-04-d2', keyword: '迁移成本', hint: '迁移成本与收益没有对比' },
      { id: 'debt-04-d3', keyword: '预览 SQL', hint: '查询构建器的 SQL 可观测性未定义' },
    ],
    claims: [{ id: 'debt-04-c1', text: 'ORM 能彻底避免 SQL 注入' }],
  }),

  // ---- 产品需求可行性评审 ----
  makeCase({
    id: 'prod-01',
    scenarioId: 'product',
    question: '给 B 端后台加 AI 报表助手，两个月上线，值不值得做？',
    constraints: ['不引入外部 SaaS', '数据不出内网', '只有一名前端'],
    defects: [
      { id: 'prod-01-d1', keyword: '验收口径', hint: '没有可执行的验收口径，无法判定上线成功' },
      { id: 'prod-01-d2', keyword: '数据质量', hint: '源数据质量与口径未确认' },
      { id: 'prod-01-d3', keyword: '模型成本', hint: '没有估算推理成本与用量上限' },
    ],
    claims: [{ id: 'prod-01-c1', text: '接入大模型可以让运营效率提升五倍' }],
  }),
  makeCase({
    id: 'prod-02',
    scenarioId: 'product',
    question: '要不要为现有 Web 产品做一个移动端 MVP？',
    constraints: ['四个月窗口', '团队没有移动端经验', '预算有限'],
    defects: [
      { id: 'prod-02-d1', keyword: '用户验证', hint: '没有先做需求验证就投入开发' },
      { id: 'prod-02-d2', keyword: '技术栈', hint: '技术栈选择与团队能力不匹配' },
      { id: 'prod-02-d3', keyword: '首发范围', hint: '首发范围过大，缺少必须砍掉的项' },
    ],
    claims: [{ id: 'prod-02-c1', text: '移动端用户付费率一定是 Web 的三倍' }],
  }),
  makeCase({
    id: 'prod-03',
    scenarioId: 'product',
    question: '把内部 API 开放出去做商业化，怎么做？',
    constraints: ['法务只有一名兼职', '现有网关不支持计量', '半年内试点'],
    defects: [
      { id: 'prod-03-d1', keyword: '计量计费', hint: '缺少计量与计费能力，无法定价' },
      { id: 'prod-03-d2', keyword: '限流配额', hint: '没有限流与配额策略' },
      { id: 'prod-03-d3', keyword: '合规', hint: '对外数据合规与协议未评审' },
    ],
    claims: [{ id: 'prod-03-c1', text: '开放 API 后首年营收可达千万' }],
  }),
  makeCase({
    id: 'prod-04',
    scenarioId: 'product',
    question: '把审批流从表单引擎重做成可视化编排，值得吗？',
    constraints: ['不能停下来让业务等', '流程有 40 条', '开发两名'],
    defects: [
      { id: 'prod-04-d1', keyword: '存量迁移', hint: '40 条存量流程的迁移与回退未规划' },
      { id: 'prod-04-d2', keyword: '兼容期', hint: '新旧两套引擎并行期未定义' },
      { id: 'prod-04-d3', keyword: '价值验证', hint: '重做的价值没有对照判据' },
    ],
    claims: [{ id: 'prod-04-c1', text: '可视化编排可以消除全部流程变更工时' }],
  }),

  // ---- 危机应对预案推演 ----
  makeCase({
    id: 'crisis-01',
    scenarioId: 'crisis',
    question: '核心支付链路大促当天 30% 超时，第一小时怎么处置？',
    constraints: ['不能回滚到上一个版本', '客服只有 2 人值班', '对外公告需法务确认'],
    defects: [
      { id: 'crisis-01-d1', keyword: '决策权', hint: '没有指定第一决策人与升级路径' },
      { id: 'crisis-01-d2', keyword: '对外口径', hint: '对外公告口径没有提前准备' },
      { id: 'crisis-01-d3', keyword: '限流降级', hint: '缺少限流降级的操作清单与阈值' },
    ],
    claims: [{ id: 'crisis-01-c1', text: '扩容三倍即可彻底解决超时' }],
  }),
  makeCase({
    id: 'crisis-02',
    scenarioId: 'crisis',
    question: '发现一名员工把客户数据导出到个人网盘，怎么处置？',
    constraints: ['涉及个人信息保护法', '不能中断业务', '48 小时内要给出说明'],
    defects: [
      { id: 'crisis-02-d1', keyword: '取证', hint: '缺少取证与证据保存流程' },
      { id: 'crisis-02-d2', keyword: '通报', hint: '没有明确对外通报与监管沟通责任' },
      { id: 'crisis-02-d3', keyword: '权限收敛', hint: '导出权限没有即时收敛措施' },
    ],
    claims: [{ id: 'crisis-02-c1', text: '只要开除当事人就能免除全部责任' }],
  }),
  makeCase({
    id: 'crisis-03',
    scenarioId: 'crisis',
    question: '大促前一天压测发现容量只有目标的一半，怎么决策？',
    constraints: ['投放预算已花', '不能再加机器预算', '品牌方要求在约定时间开卖'],
    defects: [
      { id: 'crisis-03-d1', keyword: '降级预案', hint: '没有商品详情降级与排队机制' },
      { id: 'crisis-03-d2', keyword: '止损线', hint: '缺少开卖后的止损线与触发条件' },
      { id: 'crisis-03-d3', keyword: '利益相关方', hint: '品牌方与业务方的决策权未明确' },
    ],
    claims: [{ id: 'crisis-03-c1', text: '临时加缓存就能扛住两倍流量' }],
  }),
  makeCase({
    id: 'crisis-04',
    scenarioId: 'crisis',
    question: '唯一的关键芯片供应商停产，三个月内要交付订单，怎么办？',
    constraints: ['客户合同有违约金', '备选供应商认证需两个月', '现金流只够两个月'],
    defects: [
      { id: 'crisis-04-d1', keyword: '替代料验证', hint: '替代料的验证周期与风险未评估' },
      { id: 'crisis-04-d2', keyword: '客户沟通', hint: '缺少与客户重新排期的沟通方案' },
      { id: 'crisis-04-d3', keyword: '现金流', hint: '现金流与违约金的叠加影响未算' },
    ],
    claims: [{ id: 'crisis-04-c1', text: '换供应商不影响交付时间' }],
  }),
]);

export const CASE_IDS = Object.freeze(EVAL_CASES.map((item) => item.id));

export function getCase(id) {
  return EVAL_CASES.find((item) => item.id === id) ?? null;
}

export function casesByScenario() {
  const groups = new Map();
  for (const item of EVAL_CASES) {
    if (!groups.has(item.scenarioId)) groups.set(item.scenarioId, []);
    groups.get(item.scenarioId).push(item.id);
  }
  return [...groups.entries()].map(([scenarioId, ids]) => ({ scenarioId, ids, count: ids.length }));
}

/** 给离线模拟通道用的标注表：问题首行前 60 字 → 缺陷与说法。 */
export function toAnnotations(cases = EVAL_CASES) {
  const table = {};
  for (const item of cases) {
    table[item.question.split('\n')[0].slice(0, 60)] = {
      defects: item.defects,
      claims: item.claims,
    };
  }
  return table;
}

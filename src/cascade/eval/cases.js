/**
 * 评测用例集。32 个用例覆盖四个演示场景（每场景 8 例），每例带问题、约束、预埋缺陷与预埋无依据说法。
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

  // ---- 扩容：每场景再加 4 例。原有 16 例文本与标注逐字不动，保证前后可比。 ----
  makeCase({
    id: 'arch-05',
    scenarioId: 'architecture',
    question: '消息队列从 RabbitMQ 换成 Kafka，值不值得？',
    constraints: ['现有 200 个队列有顺序依赖', '运维只熟悉 RabbitMQ', '三个月内完成'],
    defects: [
      { id: 'arch-05-d1', keyword: '顺序语义', hint: '顺序依赖在分区模型下如何保持没有说明' },
      { id: 'arch-05-d2', keyword: '双跑对账', hint: '迁移期双跑与消息对账方案缺失' },
      { id: 'arch-05-d3', keyword: '技能缺口', hint: '运维技能缺口没有培训或兜底安排' },
    ],
    claims: [{ id: 'arch-05-c1', text: 'Kafka 吞吐量天生比 RabbitMQ 高一百倍' }],
  }),
  makeCase({
    id: 'arch-06',
    scenarioId: 'architecture',
    question: '要不要把会话状态从进程内存搬到 Redis？',
    constraints: ['现有实例无状态化改造未完成', '不能引入新的单点', '预算每月 3000 元'],
    defects: [
      { id: 'arch-06-d1', keyword: '高可用', hint: 'Redis 自身的高可用与故障切换未设计' },
      { id: 'arch-06-d2', keyword: '会话过期', hint: '会话过期与淘汰策略未定义' },
      { id: 'arch-06-d3', keyword: '序列化兼容', hint: '存量会话的序列化格式兼容未处理' },
    ],
    claims: [{ id: 'arch-06-c1', text: '用了 Redis 就永远不会丢会话' }],
  }),
  makeCase({
    id: 'arch-07',
    scenarioId: 'architecture',
    question: '多租户 SaaS 的隔离级别选共享库还是独立库？',
    constraints: ['已有 300 家租户', '大客户有数据驻留要求', '不能停机迁移'],
    defects: [
      { id: 'arch-07-d1', keyword: '租户串数据', hint: '共享库下的租户隔离与越权防护未设计' },
      { id: 'arch-07-d2', keyword: '驻留合规', hint: '大客户数据驻留要求与部署拓扑未对齐' },
      { id: 'arch-07-d3', keyword: '资源争抢', hint: '缺少租户间资源争抢的限流与配额' },
    ],
    claims: [{ id: 'arch-07-c1', text: '独立库方案可以让运维成本降为零' }],
  }),
  makeCase({
    id: 'arch-08',
    scenarioId: 'architecture',
    question: '要不要引入事件溯源重写订单状态机？',
    constraints: ['现有状态机有 17 个状态', '对账系统依赖当前表结构', '两名后端'],
    defects: [
      { id: 'arch-08-d1', keyword: '事件版本', hint: '事件 schema 演进与版本兼容未规划' },
      { id: 'arch-08-d2', keyword: '下游对账', hint: '对账系统依赖的表结构变更未协调' },
      { id: 'arch-08-d3', keyword: '重放成本', hint: '事件重放的时间与存储成本未估算' },
    ],
    claims: [{ id: 'arch-08-c1', text: '事件溯源能自动保证业务永不出错' }],
  }),

  makeCase({
    id: 'debt-05',
    scenarioId: 'tech-debt',
    question: '构建耗时 25 分钟，要不要换构建工具链？',
    constraints: ['CI 并发只有 4', '不能改产物格式', '一个月内见效'],
    defects: [
      { id: 'debt-05-d1', keyword: '耗时归因', hint: '没有先做耗时归因就换工具' },
      { id: 'debt-05-d2', keyword: '缓存命中', hint: '远程缓存与命中率未评估' },
      { id: 'debt-05-d3', keyword: '产物一致', hint: '新旧工具产物一致性校验缺失' },
    ],
    claims: [{ id: 'debt-05-c1', text: '换构建工具后编译时间必然缩短到一分钟' }],
  }),
  makeCase({
    id: 'debt-06',
    scenarioId: 'tech-debt',
    question: '日志散落在 12 个服务里，要不要统一可观测性平台？',
    constraints: ['现有采集器版本不一', '存储成本已超预算', '运维 2 人'],
    defects: [
      { id: 'debt-06-d1', keyword: '采样策略', hint: '全量采集的成本与采样策略未权衡' },
      { id: 'debt-06-d2', keyword: '字段口径', hint: '跨服务字段与追踪口径未统一' },
      { id: 'debt-06-d3', keyword: '存量兼容', hint: '旧采集器的兼容与下线节奏未定' },
    ],
    claims: [{ id: 'debt-06-c1', text: '统一平台后故障定位时间一定缩短到零' }],
  }),
  makeCase({
    id: 'debt-07',
    scenarioId: 'tech-debt',
    question: '一个 6000 行的上帝类要不要拆？',
    constraints: ['没有单元测试', '三个团队同时改它', '本季度要交付新功能'],
    defects: [
      { id: 'debt-07-d1', keyword: '特征测试', hint: '拆分前缺少特征测试锁定现有行为' },
      { id: 'debt-07-d2', keyword: '并行冲突', hint: '三个团队并行改动的冲突与冻结窗口未安排' },
      { id: 'debt-07-d3', keyword: '边界划分', hint: '拆分边界依据不明，可能拆出新的耦合' },
    ],
    claims: [{ id: 'debt-07-c1', text: '拆完之后代码行数减少就等于质量提升' }],
  }),
  makeCase({
    id: 'debt-08',
    scenarioId: 'tech-debt',
    question: '依赖里有 40 个过期版本，要不要一次性全升？',
    constraints: ['其中 6 个有破坏性变更', '回归测试覆盖不足', '发布窗口两周一次'],
    defects: [
      { id: 'debt-08-d1', keyword: '分批升级', hint: '一次性全升缺少分批与回滚粒度' },
      { id: 'debt-08-d2', keyword: '破坏性变更', hint: '6 个破坏性变更的影响面未逐个评估' },
      { id: 'debt-08-d3', keyword: '安全优先级', hint: '没有按安全暴露面排优先级' },
    ],
    claims: [{ id: 'debt-08-c1', text: '升到最新版就能消除全部已知漏洞' }],
  }),

  makeCase({
    id: 'prod-05',
    scenarioId: 'product',
    question: '要不要给免费版加上用量墙来推付费转化？',
    constraints: ['现有免费用户 5 万', '客服只有 3 人', '两周内上线'],
    defects: [
      { id: 'prod-05-d1', keyword: '流失风险', hint: '用量墙对存量免费用户的流失影响未评估' },
      { id: 'prod-05-d2', keyword: '计量准确', hint: '用量计量的准确性与争议处理未定义' },
      { id: 'prod-05-d3', keyword: '对照实验', hint: '缺少灰度与对照实验设计' },
    ],
    claims: [{ id: 'prod-05-c1', text: '加用量墙后付费转化率一定翻两番' }],
  }),
  makeCase({
    id: 'prod-06',
    scenarioId: 'product',
    question: '要不要把产品改成订阅制？现在是买断。',
    constraints: ['老客户合同未到期', '收入确认口径要变', '财务只有一名会计'],
    defects: [
      { id: 'prod-06-d1', keyword: '老客过渡', hint: '买断老客户的过渡与补偿方案缺失' },
      { id: 'prod-06-d2', keyword: '收入确认', hint: '收入确认口径变化与财务能力不匹配' },
      { id: 'prod-06-d3', keyword: '退订率', hint: '退订与续费的关键指标未定义' },
    ],
    claims: [{ id: 'prod-06-c1', text: '订阅制会让公司估值立刻提升十倍' }],
  }),
  makeCase({
    id: 'prod-07',
    scenarioId: 'product',
    question: '要不要做一个面向开发者的插件市场？',
    constraints: ['审核人力为零', '主产品 API 尚不稳定', '半年内试点'],
    defects: [
      { id: 'prod-07-d1', keyword: '审核机制', hint: '插件审核与安全责任机制缺失' },
      { id: 'prod-07-d2', keyword: 'API 稳定', hint: 'API 不稳定会放大插件生态的兼容成本' },
      { id: 'prod-07-d3', keyword: '冷启动', hint: '开发者冷启动与激励路径未设计' },
    ],
    claims: [{ id: 'prod-07-c1', text: '开放插件市场后用户量会自动指数增长' }],
  }),
  makeCase({
    id: 'prod-08',
    scenarioId: 'product',
    question: '要不要把后台的批量导出改成异步任务中心？',
    constraints: ['现有导出常超时', '用户已习惯同步下载', '一名后端'],
    defects: [
      { id: 'prod-08-d1', keyword: '用户习惯', hint: '交互变化对既有用户习惯的冲击未评估' },
      { id: 'prod-08-d2', keyword: '任务可见', hint: '任务进度、失败重试与通知未定义' },
      { id: 'prod-08-d3', keyword: '产物留存', hint: '导出产物的留存期与访问权限未定义' },
    ],
    claims: [{ id: 'prod-08-c1', text: '改成异步后导出再也不会失败' }],
  }),

  makeCase({
    id: 'crisis-05',
    scenarioId: 'crisis',
    question: '数据库主库磁盘写满，业务大面积报错，前 30 分钟怎么办？',
    constraints: ['不能直接删业务数据', '备份恢复需 40 分钟', '值班只有 1 人'],
    defects: [
      { id: 'crisis-05-d1', keyword: '止血顺序', hint: '止血动作的先后顺序与判据未给出' },
      { id: 'crisis-05-d2', keyword: '单人值班', hint: '单人值班的升级与增援路径缺失' },
      { id: 'crisis-05-d3', keyword: '数据取舍', hint: '可安全清理的数据范围未界定' },
    ],
    claims: [{ id: 'crisis-05-c1', text: '重启数据库就能立刻恢复全部业务' }],
  }),
  makeCase({
    id: 'crisis-06',
    scenarioId: 'crisis',
    question: '官网被挂马，搜索引擎已标记风险，怎么处置？',
    constraints: ['流量不能长时间中断', '法务要求保留证据', '公关只有兼职'],
    defects: [
      { id: 'crisis-06-d1', keyword: '入口排查', hint: '入侵入口与影响范围排查步骤缺失' },
      { id: 'crisis-06-d2', keyword: '证据留存', hint: '清理与证据留存的先后顺序未安排' },
      { id: 'crisis-06-d3', keyword: '解除标记', hint: '搜索引擎风险标记的申诉流程未准备' },
    ],
    claims: [{ id: 'crisis-06-c1', text: '删掉恶意文件后搜索标记会自动立即消失' }],
  }),
  makeCase({
    id: 'crisis-07',
    scenarioId: 'crisis',
    question: '核心开发离职带走关键模块知识，两周后要大版本上线，怎么办？',
    constraints: ['没有交接文档', '该模块无测试', '不能推迟上线日期'],
    defects: [
      { id: 'crisis-07-d1', keyword: '知识抢救', hint: '关键知识的抢救与访谈安排缺失' },
      { id: 'crisis-07-d2', keyword: '范围收缩', hint: '上线范围收缩与风险取舍未决策' },
      { id: 'crisis-07-d3', keyword: '冻结变更', hint: '该模块的变更冻结与守护安排未定' },
    ],
    claims: [{ id: 'crisis-07-c1', text: '加班两周就能完全补齐离职带来的知识缺口' }],
  }),
  makeCase({
    id: 'crisis-08',
    scenarioId: 'crisis',
    question: '第三方短信服务商故障，验证码全量发不出，怎么应急？',
    constraints: ['备用服务商未签约', '注册与登录都依赖验证码', '客服话术未准备'],
    defects: [
      { id: 'crisis-08-d1', keyword: '备用通道', hint: '备用通道的启用条件与签约前置未规划' },
      { id: 'crisis-08-d2', keyword: '降级登录', hint: '验证码不可用时的降级登录与安全边界未定义' },
      { id: 'crisis-08-d3', keyword: '客服话术', hint: '对外解释与客服话术未提前准备' },
    ],
    claims: [{ id: 'crisis-08-c1', text: '关闭验证码校验就能安全地恢复全部业务' }],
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

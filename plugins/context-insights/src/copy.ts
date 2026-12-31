import type { ContextPanelEvent, ContextPanelToolContribution, SessionContext } from '@latch-code/plugin-sdk'
import type { InsightsSubagent } from './types.ts'

type Breakdown = NonNullable<NonNullable<SessionContext['window']>['breakdown']>
/** A window category's stable SDK ID. */
export type CategoryId = NonNullable<Breakdown['categories'][number]['id']>
/** A nested count of the Messages row. */
export type MessagePart = keyof NonNullable<Breakdown['messageBreakdown']>
/** A phrase with a count: the formatted number, then the number itself for the plural. */
export type Counted = (n: string, count: number) => string

/** The panel's words in one locale. */
export interface Copy {
  unavailable: string
  loadingOlder: string
  trend: string
  composition: string
  textInput: string
  detail: string
  instructions: string
  skills: string
  toolSchemas: string
  user: string
  assistant: string
  toolResults: string
  guide: string
  conversation: string
  images: string
  creator: string
  source: string
  items: string
  bytes: string
  note: string
  prev: string
  next: string
  latest: string
  latestMark: string
  viewTurn: Counted
  sequence: Counted
  requests: Counted
  retained: Counted
  input: string
  output: string
  cacheRead: string
  cacheWrite: string
  reasoning: string
  uncachedInput: string
  duration: string
  missing: string
  change: string
  grew(name: string, size: string): string
  shrank(name: string, size: string): string
  unchanged: string
  first: string
  reset: string
  running: string
  failed: string
  cancelled: string
  interrupted: string
  partial: Counted
  callsRequested: Counted
  biggest: string
  growth: string
  reduction: string
  net(size: string): string
  requestTools: string
  largest: string
  added: string
  additional: string
  unnamed: string
  viewTool(name: string): string
  inclusion: Record<ContextPanelToolContribution['inclusion'], string>
  claude: string
  breakdown: string
  usedCategories: string
  classified(value: string): string
  usedTotal(value: string): string
  capacityParts: string
  capacityTotal(value: string): string
  usedOther: string
  free: string
  buffer: string
  deferred: string
  deferredNote: string
  messageBreakdown: string
  messageTotal(value: string): string
  unitemized: string
  providerUsage: string
  providerSource: string
  providerInput: string
  providerOutput: string
  compaction: string
  compacted: string
  auto: string
  manual: string
  before: string
  after: string
  compactionDuration: string
  older: string
  latestWindow: string
  windowDelta(value: string): string
  largestWindowGrowth: string
  reportCount: Counted
  compactionStatus: Record<Extract<ContextPanelEvent, { kind: 'compaction' }>['status'], string>
  categories: Record<CategoryId, string>
  messageParts: Record<MessagePart, string>
  window: string
  noWindow: string
  used: string
  capacity: string
  usedOfCapacity: string
  remainingCapacity: string
  overCapacity: string
  includesBuffer: string
  fromHarness: string
  fromGateway: string
  fromModelService: string
  configuredWindow: string
  windowHistory: string
  usedTokens: string
  turn: Counted
  recent: string
  tools: string
  messagesCount: Counted
  toolsCount: Counted
  skillsCount: Counted
  submitted: string
  record: string
  fresh: string
  toolActivity: string
  unknownTool: string
  noCalls: string
  calls: Counted
  callCount: Counted
  failures: Counted
  longest(time: string): string
  totalTime(time: string): string
  jumpFailed: string
  jumpSlowest: string
  more: Counted
  vitalsTitle: string
  turnsLabel: string
  stepsLabel: string
  toolCallsLabel: string
  subagentsLabel: string
  compactionsLabel: string
  resetsLabel: string
  tokenComposition: string
  totalTokens: string
  cacheHit(rate: string): string
  reportedCost: string
  costNote: string
  timingTitle: string
  activeTime: string
  streamRate(rate: string): string
  modelTime: string
  reasoningTime: string
  toolExecTime: string
  approvalWaitTime: string
  stepTimeline: string
  stepCount: Counted
  modeTotal: string
  modeDelta: string
  stepLabel: Counted
  turnStep(turn: string, step: string): string
  stepIncrease: string
  stepDecrease: string
  latestStep: string
  locateTurn: Counted
  returnLatestStep: string
  commandsTitle: string
  commandRuns: Counted
  slowCommands: Counted
  filterAll: string
  filterFailed: string
  filterSlow: string
  exitCode(code: string): string
  moreCommands: Counted
  filesTitle: string
  fileCount: Counted
  fileTypesCount: Counted
  filterModified: string
  filterRead: string
  filterSearch: string
  filterFilesPlaceholder: string
  opReads: Counted
  opWrites: Counted
  opSearches: Counted
  opRedundant: Counted
  filterRedundant: string
  moreFiles: Counted
  subagentStatus: Record<InsightsSubagent['status'], string>
  diagnosticsTitle: string
  diagAcquisition: string
  diagExecution: string
  diagHygiene: string
  filesTouchSummary(readFiles: string, modFiles: string): string
  opsTouchSummary(reads: string, writes: string): string
  searchCount: Counted
  zeroRedundant: string
  redundantReadsCount: Counted
  failedLookupsCount: Counted
  firstTryRate(rate: string, ok: string, total: string): string
  allFirstTry: string
  unresolvedFail: string
  failStreak: Counted
  selfHealed: Counted
  jumpFailure: string
  slowSummary(n: string, maxText: string): string
  effectivePayloadRate(rate: string): string
  cleanPayload: string
  noisePayload(bytesText: string): string
  largestSingleOutput(bytesText: string): string
  lineCount: Counted
  thinkingShare(rate: string): string
  anatomyTitle: string
  anatomyBasis: string
  activeSinceTurn: Counted
  viewTreemap: string
  viewTree: string
  catToolOutputs: string
  catToolSchemas: string
  catReasoning: string
  catAssistant: string
  catUserAndRefs: string
  catInstructions: string
  entryAgentBrief: string
  entryInstructions: string
  entrySkills: string
  entrySchemas: Counted
  otherEntries: Counted
  itemCount: Counted
  statusFailed: string
  statusRedundant: string
  locateInChat: string
  openFilePreview: string
  phaseRibbonLabel: string
  phaseStart: string
  totalShort: string
  failedToolTime: string
  milestoneSpike: Counted
  milestoneCompacted: Counted
  milestoneSlow: Counted
  milestoneFailed: Counted
  milestoneReset: Counted
  stepActionsLabel: string
  turnShort: Counted
}

export const copy: Record<'zh-CN' | 'en', Copy> = {
  'zh-CN': {
    unavailable: '当前版本无法提供上下文统计，请更新 Latch。',
    loadingOlder: '正在加载更早的会话记录…',
    trend: '上下文演变',
    composition: '请求组成',
    textInput: '输入文本 · UTF-8',
    detail: '请求明细',
    instructions: '指令',
    skills: '技能',
    toolSchemas: '工具定义',
    user: '用户消息',
    assistant: 'Agent 消息',
    toolResults: '工具结果',
    guide: '指令与技能',
    conversation: '对话消息',
    images: '图片',
    creator: '含创作指引',
    source: '来源',
    items: '项数',
    bytes: 'UTF-8 字节',
    note: '按提交给模型服务的 UTF-8 文本计量。图片单独计数，token 由模型服务报告。',
    prev: '上一次请求',
    next: '下一次请求',
    latest: '回到最新请求',
    latestMark: '最新',
    viewTurn: n => `查看第 ${n} 轮对话`,
    sequence: n => `第 ${n} 次请求`,
    requests: n => `${n} 次请求`,
    retained: n => `最近 ${n} 次请求`,
    input: '输入 token',
    output: '输出 token',
    cacheRead: '缓存读取',
    cacheWrite: '缓存写入',
    reasoning: '思考推理',
    uncachedInput: '未缓存输入',
    duration: '请求耗时',
    missing: '未报告',
    change: '较上次',
    grew: (name, size) => `${name}增加 ${size}`,
    shrank: (name, size) => `${name}减少 ${size}`,
    unchanged: '各来源文本大小与上次相同',
    first: '首次记录',
    reset: '重新开始上下文',
    running: '进行中',
    failed: '请求失败',
    cancelled: '已取消',
    interrupted: '已中断',
    partial: n => `${n} 个工具定义未计入文本大小。`,
    callsRequested: n => `请求了 ${n} 次工具调用`,
    biggest: '此时占得最多',
    growth: '较上次增长最多',
    reduction: '较上次减少最多',
    net: size => `净变化 ${size}`,
    requestTools: '本次请求的工具结果',
    largest: '最大的工具结果',
    added: '本次新增结果',
    additional: '其余新增结果',
    unnamed: '工具结果',
    viewTool: name => `查看工具输出：${name}`,
    inclusion: {
      new: '本次新增',
      replayed: '已在上次带入',
      unknown: '未知何时首次带入',
    },
    claude: 'Claude SDK 测量',
    breakdown: '窗口组成',
    usedCategories: '已用上下文',
    classified: value => `已分类 ${value}`,
    usedTotal: value => `已用 ${value}`,
    capacityParts: '窗口容量分配',
    capacityTotal: value => `容量 ${value}`,
    usedOther: '其他已用上下文',
    free: '空闲空间',
    buffer: '压缩预留',
    deferred: '延迟加载',
    deferredNote: '未计入窗口占用',
    messageBreakdown: '其中，消息包含',
    messageTotal: value => `消息共 ${value}`,
    unitemized: '未细分',
    providerUsage: '最近一次模型服务用量',
    providerSource: '同一次请求，由 Claude SDK 转报',
    providerInput: '输入 tokens',
    providerOutput: '输出 tokens',
    compaction: '上下文压缩',
    compacted: '已压缩',
    auto: '自动',
    manual: '手动',
    before: '压缩前',
    after: '压缩后',
    compactionDuration: '耗时',
    older: '更早的轮次',
    latestWindow: '回到最新报告',
    windowDelta: value => `较上一轮净变化 ${value}`,
    largestWindowGrowth: '单轮增长最多',
    reportCount: n => `${n} 份报告`,
    compactionStatus: {
      in_progress: '进行中',
      completed: '已完成',
      failed: '失败',
      cancelled: '已取消',
      unknown: '结果未报告',
    },
    categories: {
      system_prompt: '系统提示词',
      system_tools: '内置工具',
      mcp_tools: 'MCP 工具',
      mcp_instructions: 'MCP 指令',
      mcp_tools_deferred: 'MCP 工具（延迟加载）',
      system_tools_deferred: '内置工具（延迟加载）',
      custom_agents: '自定义 Agent',
      memory_files: '记忆文件',
      skills: '技能',
      messages: '消息',
      autocompact_buffer: '自动压缩预留',
      compact_buffer: '压缩预留',
      free_space: '空闲空间',
    },
    messageParts: {
      toolCalls: '工具调用',
      toolResults: '工具结果',
      attachments: '附件',
      assistantMessages: 'Agent 消息',
      userMessages: '用户消息',
      redirectedContext: '重定向上下文',
      unattributed: '未归类',
    },
    window: '上下文窗口',
    noWindow: 'Harness 尚未报告窗口占用。',
    used: '已用',
    capacity: '窗口容量',
    usedOfCapacity: '已用 / 总容量',
    remainingCapacity: '剩余容量',
    overCapacity: '超出容量',
    includesBuffer: '含压缩预留',
    fromHarness: 'Harness 报告',
    fromGateway: '网关计量',
    fromModelService: '模型服务报告',
    configuredWindow: '容量来自模型设置',
    windowHistory: '逐轮窗口占用',
    usedTokens: '已用 tokens',
    turn: n => `第 ${n} 轮`,
    recent: '最近一次模型请求',
    tools: '可用工具',
    messagesCount: n => `${n} 条对话消息`,
    toolsCount: n => `${n} 个可用工具`,
    skillsCount: n => `${n} 项技能`,
    submitted: '已提交给模型服务',
    record: '会话记录',
    fresh: '最近一次重新开始上下文',
    toolActivity: '会话工具调用',
    unknownTool: '未命名工具',
    noCalls: '会话中还没有工具调用记录。',
    calls: n => `共 ${n} 次`,
    callCount: n => `${n} 次`,
    failures: n => `${n} 次失败`,
    longest: time => `单次最长实测 ${time}`,
    totalTime: time => `累计 ${time}`,
    jumpFailed: '定位失败',
    jumpSlowest: '定位最慢',
    more: n => `其余 ${n} 种工具`,
    vitalsTitle: '会话概览',
    turnsLabel: '对话轮次',
    stepsLabel: '请求步数',
    toolCallsLabel: '工具调用',
    subagentsLabel: '子 Agent',
    compactionsLabel: '压缩次数',
    resetsLabel: '重置次数',
    tokenComposition: 'Token 与缓存效率',
    totalTokens: '累计 tokens',
    cacheHit: rate => `缓存命中 ${rate}`,
    reportedCost: '报告费用',
    costNote: '由上游返回，非账单金额',
    timingTitle: '耗时与吞吐',
    activeTime: '活跃耗时',
    streamRate: rate => `${rate} tok/s`,
    modelTime: '模型生成',
    reasoningTime: '思考推理',
    toolExecTime: '工具执行',
    approvalWaitTime: '等待批准',
    stepTimeline: '逐步窗口占用',
    stepCount: n => `${n} 步记录`,
    modeTotal: '总量',
    modeDelta: '增量',
    stepLabel: n => `第 ${n} 步`,
    turnStep: (turn, step) => `第 ${turn} 轮 · 步 ${step}`,
    stepIncrease: '单步增长',
    stepDecrease: '单步回落',
    latestStep: '最新步',
    locateTurn: n => `定位第 ${n} 轮对话`,
    returnLatestStep: '回到最新步',
    commandsTitle: '命令执行',
    commandRuns: n => `${n} 条命令`,
    slowCommands: n => `${n} 次慢命令`,
    filterAll: '全部',
    filterFailed: '失败',
    filterSlow: '慢命令',
    exitCode: code => `退出码 ${code}`,
    moreCommands: n => `其余 ${n} 条命令记录`,
    filesTitle: '文件活动',
    fileCount: n => `${n} 个文件`,
    fileTypesCount: n => `${n} 类文件`,
    filterModified: '修改',
    filterRead: '读取',
    filterSearch: '搜索',
    filterFilesPlaceholder: '筛选文件路径…',
    opReads: n => `读 ${n}`,
    opWrites: n => `改 ${n}`,
    opSearches: n => `搜 ${n}`,
    opRedundant: n => `重复 ×${n}`,
    filterRedundant: '重复读',
    moreFiles: n => `其余 ${n} 项文件记录`,
    subagentStatus: {
      running: '运行中',
      waiting: '等待中',
      done: '已完成',
      failed: '失败',
      cancelled: '已取消',
      unknown: '未知',
    },
    diagnosticsTitle: '执行质量与信息获取',
    diagAcquisition: '信息获取',
    diagExecution: '执行闭环',
    diagHygiene: '载荷信噪比',
    filesTouchSummary: (readFiles, modFiles) => `读 ${readFiles} 文件 · 改 ${modFiles} 文件`,
    opsTouchSummary: (reads, writes) => `读取 ${reads} 次 · 修改 ${writes} 次`,
    searchCount: n => `搜 ${n} 次`,
    zeroRedundant: '零重复读取',
    redundantReadsCount: n => `重复读取 ${n} 次`,
    failedLookupsCount: n => `检索失败 ${n} 次`,
    firstTryRate: (rate, ok, total) => `成功率 ${rate}（${ok}/${total}）`,
    allFirstTry: '全程一次通过',
    unresolvedFail: '末尾失败未恢复',
    failStreak: n => `连续失败 ${n} 次`,
    selfHealed: n => `${n} 次失败已自愈`,
    jumpFailure: '查看失败点',
    slowSummary: (n, maxText) => `慢调用 ${n} 次 · 最慢 ${maxText}`,
    effectivePayloadRate: rate => `有效载荷 ${rate}`,
    cleanPayload: '无报错与重复载荷',
    noisePayload: bytesText => `冗余与报错 ${bytesText}`,
    largestSingleOutput: bytesText => `最大单条 ${bytesText}`,
    lineCount: n => `${n} 行`,
    thinkingShare: rate => `思考占输出 ${rate}`,
    anatomyTitle: '上下文载荷解剖',
    anatomyBasis: '当前上下文对话载荷 · UTF-8',
    activeSinceTurn: n => `自第 ${n} 轮重置起`,
    viewTreemap: '面积图',
    viewTree: '分类树',
    catToolOutputs: '工具输出',
    catToolSchemas: '工具定义',
    catReasoning: '思考推理',
    catAssistant: 'Agent 回复',
    catUserAndRefs: '用户消息与引用',
    catInstructions: '指令与技能',
    entryAgentBrief: 'Agent 指令',
    entryInstructions: '系统指令',
    entrySkills: '已启用技能',
    entrySchemas: n => `${n} 项工具定义`,
    otherEntries: n => `其余 ${n} 项`,
    itemCount: n => `${n} 项`,
    statusFailed: '失败',
    statusRedundant: '重复读取',
    locateInChat: '定位到对话',
    openFilePreview: '查看文件',
    phaseRibbonLabel: '时序执行带',
    phaseStart: '0s',
    totalShort: '总计',
    failedToolTime: '失败调用',
    milestoneSpike: n => `最大增长 #${n}`,
    milestoneCompacted: n => `已压缩 #${n}`,
    milestoneSlow: n => `最慢 #${n}`,
    milestoneFailed: n => `失败 #${n}`,
    milestoneReset: n => `重置 #${n}`,
    stepActionsLabel: '本步执行动作',
    turnShort: n => `T${n}`,
  },
  en: {
    unavailable: 'Context statistics require a newer version of Latch. Update Latch to view them.',
    loadingOlder: 'Loading earlier session history…',
    trend: 'Context history',
    composition: 'Request composition',
    textInput: 'Input text · UTF-8',
    detail: 'Request details',
    instructions: 'Instructions',
    skills: 'Skills',
    toolSchemas: 'Tool definitions',
    user: 'User messages',
    assistant: 'Agent messages',
    toolResults: 'Tool results',
    guide: 'Instructions and skills',
    conversation: 'Chat messages',
    images: 'Images',
    creator: 'Creator instructions included',
    source: 'Source',
    items: 'Items',
    bytes: 'UTF-8 bytes',
    note: 'Text sent to the model service is measured in UTF-8 bytes. Images are counted separately. Tokens come from the model service.',
    prev: 'Previous request',
    next: 'Next request',
    latest: 'Return to latest request',
    latestMark: 'Latest',
    viewTurn: n => `View turn ${n} in chat`,
    sequence: n => `Request ${n}`,
    requests: (n, count) => `${n} ${count === 1 ? 'request' : 'requests'}`,
    retained: (n, count) => (count === 1 ? 'Last request' : `Last ${n} requests`),
    input: 'Input tokens',
    output: 'Output tokens',
    cacheRead: 'Cache read',
    cacheWrite: 'Cache write',
    reasoning: 'Reasoning',
    uncachedInput: 'Uncached input',
    duration: 'Request time',
    missing: 'Not reported',
    change: 'vs previous',
    grew: (name, size) => `${name} grew by ${size}`,
    shrank: (name, size) => `${name} fell by ${size}`,
    unchanged: 'Same text size for every source',
    first: 'First observation',
    reset: 'Fresh context',
    running: 'In progress',
    failed: 'Request failed',
    cancelled: 'Cancelled',
    interrupted: 'Interrupted',
    partial: (n, count) => `${n} tool ${count === 1 ? 'definition' : 'definitions'} excluded from text size.`,
    callsRequested: (n, count) => `Requested ${n} tool ${count === 1 ? 'call' : 'calls'}`,
    biggest: 'Largest in this request',
    growth: 'Biggest growth vs previous',
    reduction: 'Biggest drop vs previous',
    net: size => `Net change ${size}`,
    requestTools: 'Tool results in this request',
    largest: 'Largest tool results',
    added: 'New tool results',
    additional: 'Other new tool results',
    unnamed: 'Tool result',
    viewTool: name => `View tool output: ${name}`,
    inclusion: {
      new: 'New in this request',
      replayed: 'Already in previous request',
      unknown: 'First inclusion unknown',
    },
    claude: 'Measured by Claude SDK',
    breakdown: 'Window breakdown',
    usedCategories: 'Context in use',
    classified: value => `Classified ${value}`,
    usedTotal: value => `Used ${value}`,
    capacityParts: 'Window capacity allocation',
    capacityTotal: value => `Capacity ${value}`,
    usedOther: 'Other context in use',
    free: 'Free space',
    buffer: 'Compaction buffer',
    deferred: 'Deferred',
    deferredNote: 'Excluded from window usage',
    messageBreakdown: 'Within messages',
    messageTotal: value => `Messages total ${value}`,
    unitemized: 'Not itemized',
    providerUsage: 'Latest provider usage',
    providerSource: 'Same request, as reported by the Claude SDK',
    providerInput: 'Input tokens',
    providerOutput: 'Output tokens',
    compaction: 'Context compaction',
    compacted: 'Compacted',
    auto: 'Automatic',
    manual: 'Manual',
    before: 'Before compaction',
    after: 'After compaction',
    compactionDuration: 'Duration',
    older: 'Earlier turns',
    latestWindow: 'Return to latest report',
    windowDelta: value => `Net change from previous turn ${value}`,
    largestWindowGrowth: 'Largest increase in one turn',
    reportCount: (n, count) => `${n} ${count === 1 ? 'report' : 'reports'}`,
    compactionStatus: {
      in_progress: 'In progress',
      completed: 'Completed',
      failed: 'Failed',
      cancelled: 'Cancelled',
      unknown: 'Outcome not reported',
    },
    categories: {
      system_prompt: 'System prompt',
      system_tools: 'Built-in tools',
      mcp_tools: 'MCP tools',
      mcp_instructions: 'MCP instructions',
      mcp_tools_deferred: 'MCP tools (deferred)',
      system_tools_deferred: 'Built-in tools (deferred)',
      custom_agents: 'Custom agents',
      memory_files: 'Memory files',
      skills: 'Skills',
      messages: 'Messages',
      autocompact_buffer: 'Automatic compaction buffer',
      compact_buffer: 'Compaction buffer',
      free_space: 'Free space',
    },
    messageParts: {
      toolCalls: 'Tool calls',
      toolResults: 'Tool results',
      attachments: 'Attachments',
      assistantMessages: 'Agent messages',
      userMessages: 'User messages',
      redirectedContext: 'Redirected context',
      unattributed: 'Unattributed',
    },
    window: 'Context window',
    noWindow: 'The Harness has not reported window usage.',
    used: 'Used',
    capacity: 'Window capacity',
    usedOfCapacity: 'Used / total capacity',
    remainingCapacity: 'Remaining capacity',
    overCapacity: 'Over capacity',
    includesBuffer: 'Includes compaction reserve',
    fromHarness: 'Reported by Harness',
    fromGateway: 'Counted by gateway',
    fromModelService: 'Reported by model service',
    configuredWindow: 'Capacity from model settings',
    windowHistory: 'Window usage by turn',
    usedTokens: 'Tokens in use',
    turn: n => `Turn ${n}`,
    recent: 'Latest model request',
    tools: 'Available tools',
    messagesCount: (n, count) => `${n} chat ${count === 1 ? 'message' : 'messages'}`,
    toolsCount: (n, count) => `${n} available ${count === 1 ? 'tool' : 'tools'}`,
    skillsCount: (n, count) => `${n} ${count === 1 ? 'skill' : 'skills'}`,
    submitted: 'Sent to the model service',
    record: 'Session history',
    fresh: 'Last fresh context',
    toolActivity: 'Tool calls in this chat',
    unknownTool: 'Unnamed tool',
    noCalls: 'No tool calls recorded in this chat yet.',
    calls: (n, count) => `${n} ${count === 1 ? 'call' : 'calls'}`,
    callCount: (n, count) => `${n} ${count === 1 ? 'call' : 'calls'}`,
    failures: (n, count) => `${n} ${count === 1 ? 'failure' : 'failures'}`,
    longest: time => `Longest measured call ${time}`,
    totalTime: time => `Total ${time}`,
    jumpFailed: 'View failure',
    jumpSlowest: 'View slowest',
    more: (n, count) => `${n} more ${count === 1 ? 'tool' : 'tools'}`,
    vitalsTitle: 'Session overview',
    turnsLabel: 'Turns',
    stepsLabel: 'Steps',
    toolCallsLabel: 'Tool calls',
    subagentsLabel: 'Subagents',
    compactionsLabel: 'Compactions',
    resetsLabel: 'Resets',
    tokenComposition: 'Tokens and cache efficiency',
    totalTokens: 'Total tokens',
    cacheHit: rate => `Cache hit ${rate}`,
    reportedCost: 'Reported cost',
    costNote: 'Reported by upstream, not a bill',
    timingTitle: 'Time and throughput',
    activeTime: 'Active time',
    streamRate: rate => `${rate} tok/s`,
    modelTime: 'Model output',
    reasoningTime: 'Reasoning',
    toolExecTime: 'Tool execution',
    approvalWaitTime: 'Approval wait',
    stepTimeline: 'Window usage by step',
    stepCount: (n, count) => `${n} ${count === 1 ? 'step' : 'steps'}`,
    modeTotal: 'Total',
    modeDelta: 'Delta',
    stepLabel: n => `Step ${n}`,
    turnStep: (turn, step) => `Turn ${turn} · Step ${step}`,
    stepIncrease: 'Step increase',
    stepDecrease: 'Step drop',
    latestStep: 'Latest step',
    locateTurn: n => `Locate turn ${n} in chat`,
    returnLatestStep: 'Return to latest step',
    commandsTitle: 'Command runs',
    commandRuns: (n, count) => `${n} ${count === 1 ? 'run' : 'runs'}`,
    slowCommands: (n, count) => `${n} slow ${count === 1 ? 'run' : 'runs'}`,
    filterAll: 'All',
    filterFailed: 'Failed',
    filterSlow: 'Slow',
    exitCode: code => `Exit ${code}`,
    moreCommands: (n, count) => `${n} more command ${count === 1 ? 'run' : 'runs'}`,
    filesTitle: 'File activity',
    fileCount: (n, count) => `${n} ${count === 1 ? 'file' : 'files'}`,
    fileTypesCount: (n, count) => `${n} file ${count === 1 ? 'type' : 'types'}`,
    filterModified: 'Modified',
    filterRead: 'Read',
    filterSearch: 'Search',
    filterFilesPlaceholder: 'Filter file path…',
    opReads: n => `R ${n}`,
    opWrites: n => `W ${n}`,
    opSearches: n => `S ${n}`,
    opRedundant: n => `Re-read ×${n}`,
    filterRedundant: 'Re-read',
    moreFiles: (n, count) => `${n} more file ${count === 1 ? 'entry' : 'entries'}`,
    subagentStatus: {
      running: 'Running',
      waiting: 'Waiting',
      done: 'Done',
      failed: 'Failed',
      cancelled: 'Cancelled',
      unknown: 'Unknown',
    },
    diagnosticsTitle: 'Execution quality & signal acquisition',
    diagAcquisition: 'Signal acquisition',
    diagExecution: 'Execution loop',
    diagHygiene: 'Payload signal-to-noise',
    filesTouchSummary: (readFiles, modFiles) => `Read ${readFiles} files · Edited ${modFiles}`,
    opsTouchSummary: (reads, writes) => `${reads} reads · ${writes} edits`,
    searchCount: (n, count) => `${n} ${count === 1 ? 'search' : 'searches'}`,
    zeroRedundant: 'No redundant reads',
    redundantReadsCount: (n, count) => `${n} redundant ${count === 1 ? 're-read' : 're-reads'}`,
    failedLookupsCount: (n, count) => `${n} failed ${count === 1 ? 'lookup' : 'lookups'}`,
    firstTryRate: (rate, ok, total) => `Success ${rate} (${ok}/${total})`,
    allFirstTry: 'Passed on first try',
    unresolvedFail: 'Unrecovered trailing failure',
    failStreak: (n, count) => `${n} consecutive ${count === 1 ? 'failure' : 'failures'}`,
    selfHealed: (n, count) => `Recovered from ${n} ${count === 1 ? 'failure' : 'failures'}`,
    jumpFailure: 'Locate failure',
    slowSummary: (n, maxText) => `${n} slow · max ${maxText}`,
    effectivePayloadRate: rate => `Effective payload ${rate}`,
    cleanPayload: 'Zero failed or redundant bytes',
    noisePayload: bytesText => `Noise & errors ${bytesText}`,
    largestSingleOutput: bytesText => `Largest item ${bytesText}`,
    lineCount: (n, count) => `${n} ${count === 1 ? 'line' : 'lines'}`,
    thinkingShare: rate => `Thinking ${rate} of output`,
    anatomyTitle: 'Active context anatomy',
    anatomyBasis: 'Active context payload · UTF-8',
    activeSinceTurn: n => `Since reset at turn ${n}`,
    viewTreemap: 'Treemap',
    viewTree: 'Categories',
    catToolOutputs: 'Tool outputs',
    catToolSchemas: 'Tool definitions',
    catReasoning: 'Reasoning',
    catAssistant: 'Agent replies',
    catUserAndRefs: 'User prompts & refs',
    catInstructions: 'Instructions & skills',
    entryAgentBrief: 'Agent instructions',
    entryInstructions: 'System instructions',
    entrySkills: 'Active skills',
    entrySchemas: (n, count) => `${n} tool ${count === 1 ? 'definition' : 'definitions'}`,
    otherEntries: (n, count) => `${n} other ${count === 1 ? 'item' : 'items'}`,
    itemCount: (n, count) => `${n} ${count === 1 ? 'item' : 'items'}`,
    statusFailed: 'Failed',
    statusRedundant: 'Redundant read',
    locateInChat: 'Locate in chat',
    openFilePreview: 'Open file',
    phaseRibbonLabel: 'Execution timeline',
    phaseStart: '0s',
    totalShort: 'Total',
    failedToolTime: 'Failed call',
    milestoneSpike: n => `Peak +Δ #${n}`,
    milestoneCompacted: n => `Compacted #${n}`,
    milestoneSlow: n => `Slowest #${n}`,
    milestoneFailed: n => `Failed #${n}`,
    milestoneReset: n => `Reset #${n}`,
    stepActionsLabel: 'Actions in this step',
    turnShort: n => `T${n}`,
  },
}

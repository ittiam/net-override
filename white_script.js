
/**
 * 白名单模式覆写脚本
 *
 * 代理组只保留：
 *   - Proxy：所有未命中白名单的流量
 *   - 国内直连：国内网站、局域网和自定义白名单
 *   - 广告拦截：广告域名直接拒绝
 *
 * 适用于 Clash Verge Rev、Mihomo Party、Sparkle 等支持 main(config) 的覆写脚本。
 */

const DIRECT_GROUP = '国内直连'
const ADS_GROUP = '广告拦截'
const PROXY_GROUP = 'Proxy'

// 部分机场会把套餐信息伪装成节点，过滤掉，避免出现在 Proxy 列表里。
const PROXY_INFO_NAME_PATTERNS = [
  /^剩余流量/,
  /^距离下次重置/,
  /^套餐到期/,
  /^到期时间/,
  /^过期时间/,
  /^永久官网/,
  /^官网[:：]/,
]

const ADBLOCK_PROVIDER = {
  type: 'http',
  format: 'mrs',
  behavior: 'domain',
  interval: 86400,
  url: 'https://github.com/217heidai/adblockfilters/raw/refs/heads/main/rules/adblockmihomo.mrs',
  path: './ruleset/adblockfilters/adblockmihomo.mrs',
}

/**
 * 额外白名单。只填写规则类型和内容，目标组会自动补成「国内直连」。
 * 支持 DOMAIN、DOMAIN-SUFFIX、DOMAIN-KEYWORD、PROCESS-NAME 等 Mihomo 规则。
 */
const extraWhitelistRules = [
  // 'DOMAIN-SUFFIX,example.cn',
  // 'DOMAIN,api.example.com',
  // 'DOMAIN-KEYWORD,intranet',
  // 'PROCESS-NAME,SunloginClient.exe',
]

function uniqueNames(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim()))]
}

function getProxyNames(config) {
  if (!Array.isArray(config.proxies)) return []

  return uniqueNames(
    config.proxies
      .map((proxy) => proxy?.name)
      .filter(
        (name) =>
          name !== 'DIRECT' &&
          name !== 'REJECT' &&
          name !== 'REJECT-DROP' &&
          !PROXY_INFO_NAME_PATTERNS.some((pattern) => pattern.test(name))
      )
  )
}

function getProviderNames(config) {
  if (!config['proxy-providers'] || typeof config['proxy-providers'] !== 'object') return []
  return Object.keys(config['proxy-providers'])
}

function createProxyGroup(config) {
  const proxyNames = getProxyNames(config)
  const providerNames = getProviderNames(config)

  if (proxyNames.length === 0 && providerNames.length === 0) {
    throw new Error('配置文件中未找到任何代理节点或 proxy-providers')
  }

  const group = {
    name: PROXY_GROUP,
    type: 'select',
  }

  if (proxyNames.length > 0) group.proxies = proxyNames
  if (providerNames.length > 0) group.use = providerNames

  return group
}

function createRules() {
  return [
    // 广告必须先于国内直连匹配，否则国内广告域名可能被直接放行。
    `GEOSITE,category-ads-all,${ADS_GROUP}`,
    `RULE-SET,adblockmihomo,${ADS_GROUP}`,
    ...extraWhitelistRules.map((rule) => `${rule},${DIRECT_GROUP}`),
    `GEOSITE,private,${DIRECT_GROUP}`,
    `GEOIP,private,${DIRECT_GROUP},no-resolve`,
    `GEOSITE,category-collaborate-cn,${DIRECT_GROUP}`,
    `GEOSITE,category-remote-control,${DIRECT_GROUP}`,
    `GEOSITE,apple@cn,${DIRECT_GROUP}`,
    `GEOSITE,microsoft@cn,${DIRECT_GROUP}`,
    `GEOSITE,steam@cn,${DIRECT_GROUP}`,
    `GEOSITE,category-games@cn,${DIRECT_GROUP}`,
    `GEOSITE,cn,${DIRECT_GROUP}`,
    `GEOIP,CN,${DIRECT_GROUP},no-resolve`,
    `MATCH,${PROXY_GROUP}`,
  ]
}

function main(config) {
  if (!config || typeof config !== 'object') {
    throw new Error('配置对象为空')
  }

  const proxyGroup = createProxyGroup(config)

  config.mode = 'rule'
  config['proxy-groups'] = [
    proxyGroup,
    {
      name: DIRECT_GROUP,
      type: 'select',
      proxies: ['DIRECT'],
    },
    {
      name: ADS_GROUP,
      type: 'select',
      proxies: ['REJECT'],
    },
  ]

  // 只保留仍被规则引用的广告规则集，减少无用的远程下载。
  config['rule-providers'] = {
    adblockmihomo: ADBLOCK_PROVIDER,
  }
  config.rules = createRules()

  return config
}

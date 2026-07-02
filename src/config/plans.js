const PLAN_CONFIG = {
  free: {
    key: 'free',
    name: 'Free',
    initialCredits: 0,
    maxSourcesQuick: 5,
    maxSourcesDeep: 5,
    deepDiveFreeUses: 1,
    canUsePremiumInQuick: false,
    canUsePremiumInDeep: false
  },
  solo: {
    key: 'solo',
    name: 'Solo',
    initialCredits: 100,
    maxSourcesQuick: 12,
    maxSourcesDeep: 16,
    deepDiveFreeUses: 0,
    canUsePremiumInQuick: false,
    canUsePremiumInDeep: true
  },
  pro: {
    key: 'pro',
    name: 'Pro',
    initialCredits: 250,
    maxSourcesQuick: 18,
    maxSourcesDeep: 25,
    deepDiveFreeUses: 0,
    canUsePremiumInQuick: false,
    canUsePremiumInDeep: true
  },
  enterprise: {
    key: 'enterprise',
    name: 'Enterprise',
    initialCredits: 500,
    maxSourcesQuick: 25,
    maxSourcesDeep: 30,
    deepDiveFreeUses: 0,
    canUsePremiumInQuick: false,
    canUsePremiumInDeep: true
  }
};

const PLAN_ORDER = ['free', 'solo', 'pro', 'enterprise'];

function normalizePlan(inputPlan) {
  const value = String(inputPlan || '').toLowerCase();
  if (PLAN_CONFIG[value]) return value;
  if (value === 'enterprisemax' || value === 'enterprise-max') return 'enterprise';
  return 'free';
}

module.exports = {
  PLAN_CONFIG,
  PLAN_ORDER,
  normalizePlan
};

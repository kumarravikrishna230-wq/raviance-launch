const supabase = require('./supabase');
const { PLAN_CONFIG, normalizePlan } = require('../config/plans');

/**
 * Fetch or create a user metadata record in Supabase.
 */
async function getOrCreateUserState(userId = 'guest', planHint = 'free') {
  try {
    if (userId === 'guest') {
      return { userId: 'guest', plan: 'free', credits: 10, deepDiveUsed: 0 };
    }

    const { data, error } = await supabase
      .from('users_metadata')
      .select('*')
      .eq('id', userId)
      .single();

    if (error && error.code === 'PGRST116') { // Record not found
      const plan = normalizePlan(planHint);
      const initialData = {
        id: userId,
        plan: plan,
        credits: PLAN_CONFIG[plan].initialCredits,
        deep_dive_used: 0,
        subscription_status: plan === 'free' ? 'none' : 'active'
      };

      const { data: newData, error: insertError } = await supabase
        .from('users_metadata')
        .insert(initialData)
        .select()
        .single();

      if (insertError) {
        console.warn('[UsageStore] Supabase unavailable; returning fallback user state. Error creating user record:', insertError?.message || insertError);
        return { userId, plan, credits: PLAN_CONFIG[plan].initialCredits, deepDiveUsed: 0 };
      }
      return {
        userId: newData.id,
        plan: newData.plan,
        credits: newData.credits,
        deepDiveUsed: newData.deep_dive_used
      };
    }

    if (error) {
      console.warn('[UsageStore] Supabase unavailable; returning fallback user state. Error fetching user record:', error?.message || error);
      return { userId, plan: 'free', credits: 10, deepDiveUsed: 0 };
    }

    return {
      userId: data.id,
      plan: data.plan,
      credits: data.credits,
      deepDiveUsed: data.deep_dive_used
    };
  } catch (err) {
    console.warn('[UsageStore] Supabase call failed; continuing without usage tracking:', err?.message || err);
    return { userId, plan: 'free', credits: 10, deepDiveUsed: 0 };
  }
}

async function setCredits(userId, credits) {
  if (userId === 'guest') return 0;
  try {
    const { data, error } = await supabase
      .from('users_metadata')
      .update({ credits: Math.max(0, Number(credits) || 0) })
      .eq('id', userId)
      .select()
      .single();

    if (error) {
      console.warn('[UsageStore] Failed to update credits; supabase unavailable:', error?.message || error);
      return Math.max(0, Number(credits) || 0);
    }
    return data?.credits || Math.max(0, Number(credits) || 0);
  } catch (err) {
    console.warn('[UsageStore] Failed to update credits; supabase unavailable:', err?.message || err);
    return Math.max(0, Number(credits) || 0);
  }
}

async function consumeCredits(userId, amount) {
  if (userId === 'guest') return false;
  try {
    const state = await getOrCreateUserState(userId);
    const need = Math.max(0, Number(amount) || 0);
    if (state.credits < need) return false;

    const { error } = await supabase
      .from('users_metadata')
      .update({ credits: state.credits - need })
      .eq('id', userId);

    if (error) {
      console.warn('[UsageStore] Failed to consume credits; supabase unavailable:', error?.message || error);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[UsageStore] Failed to consume credits; supabase unavailable:', err?.message || err);
    return false;
  }
}

async function consumeFreeDeepDive(userId, limit = 1) {
  if (userId === 'guest') return false;
  try {
    const state = await getOrCreateUserState(userId);
    if (state.deepDiveUsed >= limit) return false;

    const { error } = await supabase
      .from('users_metadata')
      .update({ deep_dive_used: state.deepDiveUsed + 1 })
      .eq('id', userId);

    if (error) {
      console.warn('[UsageStore] Failed to consume deep dive; supabase unavailable:', error?.message || error);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[UsageStore] Failed to consume deep dive; supabase unavailable:', err?.message || err);
    return false;
  }
}

async function getSummary(userId, planHint) {
  try {
    return await getOrCreateUserState(userId, planHint);
  } catch (err) {
    console.warn('[UsageStore] Failed to get summary; supabase unavailable:', err?.message || err);
    return { userId, plan: 'free', credits: 10, deepDiveUsed: 0 };
  }
}

/**
 * Updates a user to a new plan and sets expiry/credits.
 */
async function upgradeUser(userId, plan, months = 1) {
  if (userId === 'guest') return false;
  const normalized = normalizePlan(plan);
  const expiry = new Date();
  expiry.setMonth(expiry.getMonth() + months);

  const { error } = await supabase
    .from('users_metadata')
    .update({
      plan: normalized,
      credits: PLAN_CONFIG[normalized].initialCredits,
      plan_expiry: expiry.toISOString(),
      subscription_status: 'active'
    })
    .eq('id', userId);

  return !error;
}

module.exports = {
  getOrCreateUserState,
  setCredits,
  consumeCredits,
  consumeFreeDeepDive,
  getSummary,
  upgradeUser
};

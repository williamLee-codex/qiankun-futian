from pathlib import Path
import sys

# Narrow fail-closed patch for the actual production Farm API bundle. The caller
# creates an isolated copy of the prebuilt first; this script never deploys.
p = Path(sys.argv[1]).resolve()
s = p.read_text(encoding='utf-8')

def one(old, new):
    global s
    if s.count(old) != 1:
        raise SystemExit(f'Unexpected production bundle marker ({s.count(old)} matches): {old[:100]}')
    s = s.replace(old, new, 1)

one('res.json(meritState({ donations: await deps.donations(actor), mountains: await deps.mountains(actor), ownership: await deps.ownership(actor), at }));', '''const state = await deps.canonicalState(actor);
        if (!state) throw new Error("MERIT_UNAVAILABLE");
        res.json(state);''')
one('''      const donations = await deps.donations(actor);
      if (parsed.kind === "meritState") {
        res.json(meritState({ donations, mountains: await deps.mountains(actor), ownership: await deps.ownership(actor), at }));
        return;
      }
      const wallet = await deps.wallet(actor);
      res.json(quoteMeritDonation({ amount: parsed.amount, wallet, donations, at }));''', '''      if (parsed.kind === "meritState") {
        const state = await deps.canonicalState(actor);
        if (!state) throw new Error("MERIT_UNAVAILABLE");
        res.json(state); return;
      }
      if (!Number.isInteger(parsed.amount) || parsed.amount < 1 || parsed.amount > 2147483647) throw new Error("MERIT_AMOUNT_INVALID");
      const quote = await deps.canonicalQuote(actor, parsed.amount);
      if (!quote) throw new Error("MERIT_UNAVAILABLE");
      res.json(quote);''')
one('''mountFarmV2Merit(router2, {
  enabled: () => process.env.FARM_V2_MERIT_ENABLED === "1",''', '''mountFarmV2Merit(router2, {
  canonicalState: async (actor) => {
    const { rows } = await pool.query("select public.farm_v2_merit_canonical_state($1::uuid) as result", [actor]);
    const state = rows[0]?.result;
    if (!state || !/^(0|[1-9][0-9]*)$/.test(state.merit) || !Array.isArray(state.history) || !Array.isArray(state.realmRewardStatuses)) throw new Error("MERIT_UNAVAILABLE");
    return state;
  },
  canonicalQuote: async (actor, amount) => {
    const { rows } = await pool.query("select public.farm_v2_merit_canonical_quote($1::uuid,$2::integer) as result", [actor, amount]);
    const quote = rows[0]?.result;
    if (!quote || quote.amount !== amount || quote.gain !== String(amount) || !/^(0|[1-9][0-9]*)$/.test(quote.currentMerit)) throw new Error("MERIT_UNAVAILABLE");
    return quote;
  },
  enabled: () => process.env.FARM_V2_MERIT_ENABLED === "1",''')
one('var sourceHash = "0707298f6a54c88f2649478993a4c4e88e9114253a46fdd1626d92837edbca42";', 'var sourceHash = "b3973dd32e000d26edf4a0b88530ee2cebf190206d5edeff8767d937ad41ebad";')
p.write_text(s, encoding='utf-8', newline='\n')
print('Patched three exact canonical merit API markers and re-pinned the exact workshop definition; existing identity/feature guard and commit preserved.')

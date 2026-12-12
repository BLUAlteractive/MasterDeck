import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { shellTheme } from '@deckforge/ui';
import type {
  activitySummarySchema,
  pressJobsSchema,
} from '@deckforge/contracts';
import type { CollectionClient } from '../collection/client';
import { Action } from '../collection/controls';
type Summary = ReturnType<typeof activitySummarySchema.parse>;
type Jobs = ReturnType<typeof pressJobsSchema.parse>;
const text = { color: shellTheme.text, fontSize: 16, lineHeight: 24 };
export function TrailSummary({
  summary,
  jobs,
}: {
  summary: Summary | null;
  jobs: Jobs | null;
}) {
  return (
    <View style={{ gap: 10 }}>
      <Text style={[text, { fontSize: 24 }]} accessibilityRole="header">
        Trail Credit earning hub
      </Text>
      <Text style={text}>
        Local device records are raw diagnostics. Only the server's canonical
        accepted activity earns Trail Credits or walking imprint progress.
        Overlapping devices and repeated imports never add another reward.
      </Text>
      {!summary ? (
        <Text style={text}>
          Connect your account and refresh to see accepted activity. No totals
          are estimated here.
        </Text>
      ) : (
        <>
          <Text style={text}>
            UTC source day {summary.day}: {summary.acceptedSteps} accepted
            steps; {summary.trailCreditsGranted} Trail Credits issued for this
            source day. Late imports may belong to a different source day.
          </Text>
          <Text style={text}>
            UTC grant-day allowance: {summary.dailyAllowance.earned} earned from
            activity and nonwalking quests together;{' '}
            {summary.dailyAllowance.remaining} remaining
            {summary.dailyAllowance.cap === null
              ? ' · earning policy unavailable'
              : ` of ${summary.dailyAllowance.cap}`}
            . Spending does not restore the daily allowance.
          </Text>
          {summary.policy ? (
            <Text style={text}>
              Source-day policy {summary.policy.version}:{' '}
              {summary.policy.stepsPerCredit} accepted steps per Trail Credit;
              source-day cap {summary.policy.dailyCreditCap}. Current grant-day
              limits also apply.
            </Text>
          ) : null}
          <Text style={text}>
            Server upload consent: {summary.consented ? 'on' : 'off'}. Native
            read permission and server consent are separate choices.
          </Text>
          {!summary.available ? (
            <Text style={text}>
              A trusted activity verifier is not configured. Native read
              diagnostics cannot be submitted as reward proof.
            </Text>
          ) : null}
          {summary.reviewRequired ? (
            <Text style={text} accessibilityLiveRegion="polite">
              An activity correction needs review. New rewards, functional
              credit spending and Press claims are held; existing cards and game
              access are preserved.
            </Text>
          ) : null}
          <Text style={text}>Source coverage for this UTC source day:</Text>
          {summary.sources.length ? (
            summary.sources.map((s) => (
              <Text key={s.source} style={text}>
                {s.source === 'HEALTHKIT' ? 'HealthKit' : 'Health Connect'}:{' '}
                {s.acceptedRecords} accepted records, {s.excludedRecords}{' '}
                excluded. These are server records, not a list of connected
                devices or an OS permission claim.
              </Text>
            ))
          ) : (
            <Text style={text}>No canonical source records for this day.</Text>
          )}
        </>
      )}
      {jobs?.active ? (
        <Text style={text}>
          Press {jobs.active.status}: {jobs.active.acceptedSteps} accepted
          walking steps + {jobs.active.accessibleUnits} nonwalking units /{' '}
          {jobs.active.definition.requiredSteps}. The credit cap does not stop
          independently eligible imprint progress.
        </Text>
      ) : (
        <Text style={text}>
          No active Press job reported. Install a matching earned screen/card
          before enrolling in an equivalent imprint quest.
        </Text>
      )}
      <Text style={text}>
        Health or GPS denial does not block ordinary games or reviewed
        nonwalking quests. Quests can provide the configured equivalent imprint
        units and required earned ink; they never fabricate walking records.
      </Text>
    </View>
  );
}
export function TrailHub({
  client,
  onPrivacy,
  onPress,
}: {
  client: CollectionClient | null;
  onPrivacy?: () => void;
  onPress?: () => void;
}) {
  const [summary, setSummary] = useState<Summary | null>(null),
    [jobs, setJobs] = useState<Jobs | null>(null),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    life = useRef<AbortController | null>(null),
    working = useRef(false);
  async function refresh(c: CollectionClient, signal: AbortSignal) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      const [s, j] = await Promise.all([
        c.activitySummary(signal),
        c.pressJobs(signal),
      ]);
      if (!signal.aborted) {
        setSummary(s);
        setJobs(j);
        setNotice('Server activity refreshed.');
      }
    } catch {
      if (!signal.aborted)
        setNotice(
          'Could not refresh accepted activity; displayed totals may be older. No reward was requested.',
        );
    } finally {
      working.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const c = new AbortController();
    life.current = c;
    if (client) void refresh(client, c.signal);
    return () => c.abort();
  }, [client]);
  return (
    <View style={{ gap: 12 }}>
      <TrailSummary summary={summary} jobs={jobs} />
      <Action
        label="Refresh accepted activity and shared daily allowance"
        disabled={!client || busy}
        onPress={() => {
          if (client && life.current) void refresh(client, life.current.signal);
        }}
      />
      {onPrivacy ? (
        <Action
          label="Manage server activity consent in Privacy"
          onPress={onPrivacy}
        />
      ) : null}
      {onPress ? (
        <Action label="Open Printing Press" onPress={onPress} />
      ) : null}
      <Text style={text} accessibilityLiveRegion="polite">
        {notice}
      </Text>
    </View>
  );
}

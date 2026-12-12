import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Animated, ScrollView, Text as NativeText, View } from 'react-native';
import { shellTheme } from '@deckforge/ui';
import { getFace } from '@deckforge/game-core';
import {
  pressJobsSchema,
  screenCatalogSchema,
  screenInventorySchema,
  pressClaimReceiptSchema,
  cardHistoryResponseSchema,
  type OwnedCard,
  type PendingPress,
} from '@deckforge/contracts';
import { Action } from '../collection/controls';
import { CollectionError, type CollectionClient } from '../collection/client';
import { useFeedback } from '../experience/Feedback';
import { attemptPress, readPendingPress } from './pending';
type Job = NonNullable<ReturnType<typeof pressJobsSchema.parse>['active']>;
type Screen = ReturnType<typeof screenInventorySchema.parse>['screens'][number];
type Pattern = ReturnType<typeof screenCatalogSchema.parse>['patterns'][number];
type Claim = ReturnType<typeof pressClaimReceiptSchema.parse>;
type History = ReturnType<typeof cardHistoryResponseSchema.parse>;
function Text(props: ComponentProps<typeof NativeText>) {
  return (
    <NativeText
      {...props}
      style={[
        { color: shellTheme.text, fontSize: 16, lineHeight: 24 },
        props.style,
      ]}
    />
  );
}
export function PressPlaten({
  job,
  receipt,
}: {
  job: Job | null;
  receipt: Claim | null;
}) {
  const { reduceMotion } = useFeedback(),
    opacity = useRef(new Animated.Value(1)).current,
    imprint = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    opacity.setValue(1);
    if (reduceMotion || !receipt) return;
    opacity.setValue(0.5);
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: 300,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [receipt, reduceMotion, opacity]);
  const progress = job ? job.acceptedSteps + job.accessibleUnits : 0,
    required = job?.definition.requiredSteps ?? 1;
  useEffect(() => {
    const percent = Math.min(100, (100 * progress) / required);
    if (reduceMotion) {
      imprint.setValue(percent);
      return;
    }
    const animation = Animated.timing(imprint, {
      toValue: percent,
      duration: 240,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, required, reduceMotion, imprint]);
  return (
    <View
      style={{
        borderWidth: 2,
        borderColor: '#aab7ba',
        borderRadius: 12,
        padding: 18,
        gap: 12,
        backgroundColor: shellTheme.surface,
      }}
    >
      <Text accessibilityRole="header" style={{ fontSize: 24 }}>
        Printing Press
      </Text>
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          height: 12,
          borderRadius: 6,
          backgroundColor: '#607682',
          marginHorizontal: 16,
        }}
      />
      <Text>Original platen · one card · one earned Printing Screen</Text>
      {job ? (
        <>
          <Text>
            {job.definition.name}: {job.definition.branch} Level{' '}
            {job.definition.sourceLevel} → Level {job.definition.targetLevel}.
            Original card {job.cardId}.
          </Text>
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Server confirmed imprint progress"
            accessibilityValue={{
              min: 0,
              max: required,
              now: progress,
              text: `${progress} of ${required}`,
            }}
          >
            <View
              style={{
                height: 16,
                backgroundColor: '#263b46',
                borderRadius: 8,
                overflow: 'hidden',
              }}
            >
              <Animated.View
                style={{
                  height: 16,
                  width: imprint.interpolate({
                    inputRange: [0, 100],
                    outputRange: ['0%', '100%'],
                  }),
                  backgroundColor: shellTheme.accent,
                }}
              />
            </View>
          </View>
          <Text accessibilityLiveRegion="polite">
            {job.status}: {progress}/{required} imprint units.{' '}
            {job.acceptedSteps} accepted walking steps + {job.accessibleUnits}{' '}
            nonwalking quest units.
          </Text>
          <Text>
            Claim consumes this screen and {job.definition.requiredTrailInk}{' '}
            bound Trail Ink. The same card keeps its identity; fusion is
            separate. Games use its old level until claim; a card held in a
            match must wait.
          </Text>
          <Text>
            {progress === 0
              ? 'Cancel now returns the unused screen; no Trail Credits are refunded.'
              : job.definition.cancelAfterProgress === 'DISABLED'
                ? 'Cancellation is disabled after progress. Pause preserves the screen and imprint.'
                : 'Cancellation forfeits this screen and progress; no currency refund.'}
          </Text>
        </>
      ) : (
        <Text>
          No active print. Choose an eligible owned card and matching screen
          below. No progress is estimated locally.
        </Text>
      )}
      {receipt ? (
        <Animated.View style={{ opacity, gap: 8 }}>
          <Text accessibilityRole="header">Print confirmed</Text>
          <Text accessibilityLiveRegion="polite">
            Original card {receipt.cardId} is now Level {receipt.level}. Screen
            consumed once; {receipt.inkConsumed} Trail Ink consumed. No second
            card was created.
          </Text>
          <Text>Ownership event {receipt.ownershipEventId}</Text>
        </Animated.View>
      ) : null}
    </View>
  );
}
export function PressRecipe({
  screen,
  card,
}: {
  screen: Screen | null;
  card: OwnedCard | null;
}) {
  if (!screen)
    return (
      <Text>Select an AVAILABLE earned screen to see its exact recipe.</Text>
    );
  const d = screen.definition,
    match =
      card?.status === 'OWNED' &&
      card.branch === d.branch &&
      card.level === d.sourceLevel;
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header">Print preview</Text>
      <Text>
        {d.name} · {d.branch} Level {d.sourceLevel} → {d.targetLevel}. Requires{' '}
        {d.requiredSteps} accepted steps or configured equivalent quest units,
        plus {d.requiredTrailInk} Trail Ink at claim. Recipe {d.ruleVersion}.
      </Text>
      <Text>
        {match
          ? `${getFace(card.faceId).label} keeps instance ${card.instanceId}; its level changes only after server-confirmed claim.`
          : 'Choose an owned, unlocked card matching this branch and source level. Level 5/6 cards are terminal.'}
      </Text>
      <Text>
        Cancel before progress returns the screen. After progress:{' '}
        {d.cancelAfterProgress === 'DISABLED'
          ? 'cancellation disabled'
          : 'screen forfeited, no refund'}
        . Health/GPS access is optional; reviewed nonwalking quests are
        available in Activity when configured.
      </Text>
    </View>
  );
}
export function Press({
  client,
  makeId,
  onChanged,
}: {
  client: CollectionClient | null;
  makeId: () => string;
  onChanged: () => void;
}) {
  const [catalog, setCatalog] = useState<
      ReturnType<typeof screenCatalogSchema.parse>
    >({ available: false, patterns: [] }),
    [screens, setScreens] = useState<Screen[]>([]),
    [screenCursor, setScreenCursor] = useState<string | null>(null),
    [cards, setCards] = useState<OwnedCard[]>([]),
    [cardCursor, setCardCursor] = useState<string | null>(null),
    [jobs, setJobs] = useState<ReturnType<typeof pressJobsSchema.parse>>({
      available: false,
      active: null,
    }),
    [cardId, setCardId] = useState(''),
    [screenId, setScreenId] = useState(''),
    [credits, setCredits] = useState(''),
    [ink, setInk] = useState(''),
    [owner, setOwner] = useState<string | null>(null),
    [guest, setGuest] = useState(true),
    [pending, setPending] = useState<PendingPress | null>(null),
    [receipt, setReceipt] = useState<Claim | null>(null),
    [history, setHistory] = useState<History | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [confirmCancel, setConfirmCancel] = useState(false);
  const life = useRef<AbortController | null>(null),
    working = useRef(false);
  const card = cards.find((c) => c.instanceId === cardId) ?? null,
    screen =
      screens.find(
        (s) => s.screenId === screenId && s.status === 'AVAILABLE',
      ) ?? null,
    job = jobs.active;
  const disabled = busy || !!pending || !owner || guest;
  async function refresh(c: CollectionClient, signal: AbortSignal) {
    const [catalog, inventory, cards, jobs, wallet, supply] = await Promise.all(
      [
        c.screenCatalog(signal),
        c.screens(undefined, signal),
        c.list(undefined, signal),
        c.pressJobs(signal),
        c.wallets(),
        c.supplies(signal),
      ],
    );
    if (signal.aborted) return;
    setCatalog(catalog);
    setScreens(inventory.screens);
    setScreenCursor(inventory.nextCursor);
    setCards(cards.items);
    setCardCursor(cards.nextCursor);
    setJobs(jobs);
    setCredits(wallet.trailCredits);
    setInk(supply.trailInk);
  }
  useEffect(() => {
    const c = new AbortController();
    life.current = c;
    if (client)
      void (async () => {
        const p = await client.bootstrap(c.signal),
          { credentialStorage } = await import('../session/nativeStorage'),
          saved = await readPendingPress(
            credentialStorage,
            p.userId,
            client.apiOrigin,
          );
        if (c.signal.aborted) return;
        setOwner(p.userId);
        setGuest(p.isGuest);
        setPending(saved);
        await refresh(client, c.signal);
      })().catch(() => {
        if (!c.signal.aborted)
          setNotice(
            'Could not refresh the Press. Saved actions can still be recovered.',
          );
      });
    return () => c.abort();
  }, [client]);
  async function act(input: PendingPress) {
    if (!client || !owner || working.current) return;
    const signal = life.current!.signal;
    working.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { credentialStorage } = await import('../session/nativeStorage');
      const { result, cleanupPending } = await attemptPress(
        credentialStorage,
        client,
        owner,
        input,
        signal,
      );
      if (signal.aborted) return;
      setPending(cleanupPending ? input : null);
      setConfirmCancel(false);
      setNotice(
        cleanupPending
          ? 'Confirmed by the server. Retry the saved action to finish local cleanup.'
          : 'Press action confirmed.',
      );
      if ('ownershipEventId' in result) {
        setReceipt(result);
        onChanged();
        setHistory(await client.history(result.cardId, 0, signal));
      }
      await refresh(client, signal);
    } catch (error) {
      if (!signal.aborted) {
        try {
          const { credentialStorage } =
            await import('../session/nativeStorage');
          setPending(
            await readPendingPress(credentialStorage, owner, client.apiOrigin),
          );
        } catch {
          setPending(input);
        }
        setNotice(
          error instanceof CollectionError
            ? error.message
            : 'Could not finish refreshing. Recover any saved action before starting another. A timeout does not mean cancellation.',
        );
      }
    } finally {
      working.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  async function load(kind: 'cards' | 'screens' | 'history') {
    if (!client || working.current) return;
    const signal = life.current!.signal;
    working.current = true;
    setBusy(true);
    try {
      if (kind === 'cards' && cardCursor) {
        const p = await client.list(cardCursor, signal);
        if (!signal.aborted) {
          setCards((v) => [
            ...v,
            ...p.items.filter(
              (c) => !v.some((old) => old.instanceId === c.instanceId),
            ),
          ]);
          setCardCursor(p.nextCursor);
        }
      }
      if (kind === 'screens' && screenCursor) {
        const p = await client.screens(screenCursor, signal);
        if (!signal.aborted) {
          setScreens((v) => [
            ...v,
            ...p.screens.filter(
              (s) => !v.some((old) => old.screenId === s.screenId),
            ),
          ]);
          setScreenCursor(p.nextCursor);
        }
      }
      if (kind === 'history') {
        const id = receipt?.cardId ?? job?.cardId ?? card?.instanceId;
        if (id) {
          const p = await client.history(
            id,
            history?.instanceId === id ? (history.nextVersion ?? 0) : 0,
            signal,
          );
          if (!signal.aborted)
            setHistory((v) =>
              v?.instanceId === p.instanceId && history?.nextVersion
                ? { ...p, events: [...v.events, ...p.events] }
                : p,
            );
        }
      }
    } catch {
      if (!signal.aborted)
        setNotice('Could not load this page. No item was changed.');
    } finally {
      working.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <ScrollView
      contentContainerStyle={{
        padding: 20,
        gap: 16,
        backgroundColor: shellTheme.background,
        flexGrow: 1,
      }}
    >
      <PressPlaten job={job} receipt={receipt} />
      {!client ? (
        <Text>
          Connect your account to use earned screens and the Printing Press.
          Preview does not grant progress or cards.
        </Text>
      ) : (
        <>
          <Text>
            Server balances: {credits || 'unavailable'} Trail Credits ·{' '}
            {ink || 'unavailable'} bound Trail Ink. Functional screens use
            earned Trail Credits only.
          </Text>
          {guest ? (
            <Text>
              Link your account before spending Trail Credits or installing a
              screen.
            </Text>
          ) : null}
          {!jobs.available || !catalog.available ? (
            <Text>
              Reviewed Press recipes or job policy are unavailable for new
              admission. Existing jobs and saved receipts remain recoverable. No
              step/GPS proof provider is implied.
            </Text>
          ) : null}
          {pending ? (
            <>
              <Text accessibilityLiveRegion="polite">
                Saved {pending.kind} action. Keep its original command until the
                server resolves the outcome.
              </Text>
              <Action
                label="Recover saved Press action"
                disabled={busy}
                onPress={() => void act(pending)}
              />
            </>
          ) : null}
          <Action
            label="Refresh Press and server balances"
            disabled={busy}
            onPress={() => {
              if (!client || !life.current) return;
              setBusy(true);
              void refresh(client, life.current.signal)
                .catch(() => {
                  if (!life.current?.signal.aborted)
                    setNotice('Refresh failed; no item was changed.');
                })
                .finally(() => {
                  if (!life.current?.signal.aborted) setBusy(false);
                });
            }}
          />
          {job ? (
            <>
              {job.status === 'ACTIVE' ? (
                <Action
                  label="Pause imprint — preserve screen and progress"
                  disabled={disabled}
                  onPress={() =>
                    void act({
                      kind: 'COMMAND',
                      command: {
                        commandId: makeId(),
                        jobId: job.id,
                        expectedVersion: job.stateVersion,
                        action: 'PAUSE',
                      },
                    })
                  }
                />
              ) : null}
              {job.status === 'PAUSED' ? (
                <Action
                  label="Resume imprint — new accepted activity only"
                  disabled={disabled || !jobs.available}
                  onPress={() =>
                    void act({
                      kind: 'COMMAND',
                      command: {
                        commandId: makeId(),
                        jobId: job.id,
                        expectedVersion: job.stateVersion,
                        action: 'RESUME',
                      },
                    })
                  }
                />
              ) : null}
              {job.status === 'READY_TO_CLAIM' ? (
                <Action
                  label={`Claim print — consume screen and ${job.definition.requiredTrailInk} Trail Ink`}
                  disabled={disabled}
                  onPress={() =>
                    void act({
                      kind: 'CLAIM',
                      command: {
                        commandId: makeId(),
                        jobId: job.id,
                        expectedVersion: job.stateVersion,
                      },
                    })
                  }
                />
              ) : null}
              {job.acceptedSteps + job.accessibleUnits === 0 ||
              job.definition.cancelAfterProgress === 'FORFEIT_SCREEN' ? (
                <>
                  <Action
                    label="Review cancellation"
                    disabled={disabled}
                    onPress={() => setConfirmCancel(true)}
                  />
                  {confirmCancel ? (
                    <>
                      <Text>
                        {job.acceptedSteps + job.accessibleUnits === 0
                          ? 'Your unused screen returns to inventory.'
                          : 'This forfeits the screen and all imprint progress.'}{' '}
                        No currency refund. Card stays at its current level.
                      </Text>
                      <Action
                        label="Confirm cancel print"
                        disabled={disabled}
                        onPress={() =>
                          void act({
                            kind: 'COMMAND',
                            command: {
                              commandId: makeId(),
                              jobId: job.id,
                              expectedVersion: job.stateVersion,
                              action: 'CANCEL',
                            },
                          })
                        }
                      />
                      <Action
                        label="Keep print"
                        onPress={() => setConfirmCancel(false)}
                      />
                    </>
                  ) : null}
                </>
              ) : null}
            </>
          ) : (
            <>
              <Text accessibilityRole="header">Choose an owned card</Text>
              {cards.map((c) => (
                <Action
                  key={c.instanceId}
                  label={`${getFace(c.faceId).label} · ${c.branch} Level ${c.level} · ${c.status} · ${c.instanceId}`}
                  selected={cardId === c.instanceId}
                  disabled={disabled || c.status !== 'OWNED' || c.level >= 5}
                  onPress={() => setCardId(c.instanceId)}
                />
              ))}
              {cardCursor ? (
                <Action
                  label="Load more owned cards"
                  disabled={busy}
                  onPress={() => void load('cards')}
                />
              ) : null}
              <Text accessibilityRole="header">
                Choose an owned Printing Screen
              </Text>
              {screens
                .filter((s) => s.status === 'AVAILABLE')
                .map((s) => (
                  <Action
                    key={s.screenId}
                    label={`${s.definition.name} · ${s.definition.branch} ${s.definition.sourceLevel} to ${s.definition.targetLevel} · screen ${s.screenId}`}
                    selected={screenId === s.screenId}
                    disabled={disabled}
                    onPress={() => setScreenId(s.screenId)}
                  />
                ))}
              {screenCursor ? (
                <Action
                  label="Load more owned screens"
                  disabled={busy}
                  onPress={() => void load('screens')}
                />
              ) : null}
              <PressRecipe screen={screen} card={card} />
              <Action
                label="Install this card and screen — no consumption until claim"
                disabled={
                  disabled ||
                  !jobs.available ||
                  !card ||
                  !screen ||
                  card.status !== 'OWNED' ||
                  card.level !== screen.definition.sourceLevel ||
                  card.branch !== screen.definition.branch
                }
                onPress={() => {
                  if (card && screen)
                    void act({
                      kind: 'START',
                      command: {
                        commandId: makeId(),
                        cardId: card.instanceId,
                        screenId: screen.screenId,
                        expectedCardVersion: card.stateVersion,
                        expectedScreenVersion: screen.stateVersion,
                      },
                    });
                }}
              />
            </>
          )}
          <Text accessibilityRole="header">Earned screen shop</Text>
          {catalog.patterns.map((p) => (
            <ScreenOffer
              key={p.id}
              pattern={p}
              disabled={disabled || !catalog.available}
              buy={() =>
                void act({
                  kind: 'BUY',
                  patternId: p.id,
                  command: {
                    commandId: makeId(),
                    expectedDefinitionHash: p.definitionHash,
                  },
                })
              }
            />
          ))}
          {!catalog.patterns.length ? (
            <Text>
              No reviewed screens are currently offered. No prototype price is
              treated as a live offer.
            </Text>
          ) : null}
          <Action
            label="View original issuance and print lineage"
            disabled={busy || !(receipt || job || card)}
            onPress={() => void load('history')}
          />
          {history ? (
            <View style={{ gap: 8 }}>
              <Text>
                Original instance {history.instanceId} · origin event{' '}
                {history.originEventId ?? 'unavailable'} · version{' '}
                {history.currentVersion}
              </Text>
              {history.events.map((e) => (
                <Text key={e.eventId}>
                  Version {e.stateVersion}: {e.action}
                  {e.state
                    ? ` · ${e.state.branch} Level ${e.state.level}`
                    : ''}{' '}
                  · {e.recordedAt}
                </Text>
              ))}
              {history.nextVersion ? (
                <Action
                  label="Load more lineage events"
                  disabled={busy}
                  onPress={() => void load('history')}
                />
              ) : null}
            </View>
          ) : null}
        </>
      )}
      <Text accessibilityLiveRegion="polite">{notice}</Text>
    </ScrollView>
  );
}
function ScreenOffer({
  pattern: p,
  disabled,
  buy,
}: {
  pattern: Pattern;
  disabled: boolean;
  buy: () => void;
}) {
  const d = p.definition;
  return (
    <View style={{ gap: 8 }}>
      <Text>
        {d.name}: {d.branch} {d.sourceLevel} → {d.targetLevel};{' '}
        {d.requiredSteps} imprint units and {d.requiredTrailInk} earned ink at
        claim. One-time screen, {d.creditPrice} Trail Credits. No purchased
        speed or power.
      </Text>
      <Action
        label={`Buy ${d.name} for ${d.creditPrice} earned Trail Credits`}
        disabled={disabled}
        onPress={buy}
      />
    </View>
  );
}

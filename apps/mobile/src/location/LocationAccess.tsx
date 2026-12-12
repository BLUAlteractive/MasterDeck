import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, ScrollView, Text } from 'react-native';
import { shellTheme } from '@deckforge/ui';
import type { CollectionClient } from '../collection/client';
import type { locationBridge } from './bridge';
import { Action } from '../collection/controls';
export function LocationExplanation() {
  return (
    <>
      <Text
        style={{ color: shellTheme.text, fontSize: 24 }}
        accessibilityRole="header"
      >
        Explore location access
      </Text>
      <Text style={{ color: shellTheme.text }}>
        Optional foreground location is for safe public Explore drops and trails
        when reviewed services are available. Games, ordinary step-based
        Printing Press jobs and nonwalking quests do not need GPS.
      </Text>
      <Text style={{ color: shellTheme.text }}>
        Enable separate server consent in Privacy, then explicitly request OS
        foreground access. This check reads one fresh fix, removes its
        subscription and retains no coordinates or route history. Backgrounding,
        cancellation or revocation discards the result. A native fix is not
        trusted server reward proof.
      </Text>
      <Text style={{ color: shellTheme.text }}>
        Local diagnostic filter: at most 15 seconds old and 50 metres reported
        accuracy; detected mock fixes are excluded. A missing mock flag remains
        unknown. Server reward validation has independent reviewed requirements;
        this screen grants nothing.
      </Text>
    </>
  );
}
export function LocationAccess({
  client,
  onPrivacy,
}: {
  client: CollectionClient | null;
  onPrivacy: () => void;
}) {
  const [notice, setNotice] = useState('No location requested.'),
    [busy, setBusy] = useState(false),
    life = useRef(true),
    working = useRef(false),
    consent = useRef(false),
    generation = useRef(0),
    bridge = useRef<ReturnType<typeof locationBridge> | null>(null);
  useEffect(() => {
    life.current = true;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        generation.current++;
        consent.current = false;
        bridge.current?.cancel();
        setNotice('Location discarded while app is not active.');
      }
    });
    return () => {
      life.current = false;
      generation.current++;
      consent.current = false;
      bridge.current?.cancel();
      sub.remove();
    };
  }, []);
  async function run(read: boolean) {
    if (!client || working.current || AppState.currentState !== 'active')
      return;
    const version = generation.current;
    working.current = true;
    setBusy(true);
    try {
      const state = await client.privacyState();
      if (
        !life.current ||
        version !== generation.current ||
        AppState.currentState !== 'active'
      )
        return;
      consent.current =
        state.choices.foregroundLocation && state.policy !== null;
      if (!consent.current) throw new Error('CONSENT_REQUIRED');
      if (!bridge.current) {
        const { createDeviceLocation } = await import('./native');
        if (
          !life.current ||
          version !== generation.current ||
          AppState.currentState !== 'active'
        )
          return;
        bridge.current = createDeviceLocation(() => consent.current);
      }
      if (read) {
        const { timestamp } = await bridge.current.read();
        const latest = await client.privacyState();
        if (
          !life.current ||
          version !== generation.current ||
          AppState.currentState !== 'active'
        )
          return;
        consent.current =
          latest.choices.foregroundLocation && latest.policy !== null;
        if (
          life.current &&
          AppState.currentState === 'active' &&
          consent.current &&
          Date.now() - timestamp <= 15000
        )
          setNotice(
            'Fresh foreground diagnostic passed; coordinates discarded. No reward or trusted proof was created.',
          );
        else throw new Error('LOCATION_DISCARDED');
      } else {
        const permission = await bridge.current.requestPermission();
        if (life.current)
          setNotice(
            `Foreground access: ${permission}. No location has been read.`,
          );
      }
    } catch {
      if (life.current)
        setNotice(
          'No location accepted. Check reviewed server consent, OS access, freshness and accuracy. Games and ordinary Press progress remain available.',
        );
    } finally {
      working.current = false;
      if (life.current) setBusy(false);
    }
  }
  return (
    <ScrollView
      contentContainerStyle={{
        padding: 20,
        gap: 14,
        backgroundColor: shellTheme.background,
        flexGrow: 1,
      }}
    >
      <LocationExplanation />
      {!client ? (
        <Text style={{ color: shellTheme.text }}>
          Connect your account and review consent before requesting foreground
          access.
        </Text>
      ) : null}
      <Action
        label="Manage foreground location consent in Privacy"
        onPress={onPrivacy}
      />
      <Action
        label="Request optional foreground location access"
        disabled={!client || busy}
        onPress={() => void run(false)}
      />
      <Action
        label="Check one foreground fix — no reward"
        disabled={!client || busy}
        onPress={() => void run(true)}
      />
      <Action
        label="Stop location check and discard result"
        onPress={() => {
          generation.current++;
          consent.current = false;
          bridge.current?.cancel();
          setNotice('Location check stopped; no coordinates retained.');
        }}
      />
      <Action
        label="Open OS settings to revoke location access"
        onPress={() =>
          void Linking.openSettings().catch(() =>
            setNotice('Open app permissions in your device settings.'),
          )
        }
      />
      <Text style={{ color: shellTheme.text }} accessibilityLiveRegion="polite">
        {notice}
      </Text>
    </ScrollView>
  );
}

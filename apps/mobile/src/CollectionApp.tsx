import { LocationAccess } from './location/LocationAccess';
import { Press } from './press/Press';
import { Packs } from './packs/Packs';
import { Wallets } from './wallets/Wallets';
import { PrivacyPanel } from './privacy/PrivacyPanel';
import { FeedbackProvider } from './experience/Feedback';
import { GettingStarted } from './experience/GettingStarted';
import { Tournaments } from './tournaments/Tournaments';
import { Storefront } from './commerce/Storefront';
import { Activity } from './activity/Activity';
import { Fusion } from './fusion/Fusion';
import { SpadesLobby } from './play/SpadesLobby';
import { useMemo, useState } from 'react';
import { View, ScrollView } from 'react-native';
import { Action } from './collection/controls';
import { Archive } from './collection/Archive';
import type { CollectionClient } from './collection/client';
import { randomUUID } from 'expo-crypto';
import { PlayLobby } from './play/PlayLobby';
import { Gallery } from './collection/Gallery';
import {
  createCollectionClient,
  type CollectionConnection,
} from './collection/client';
/** The managed-auth host supplies a refresh-aware getter and changes sessionKey on account/logout.
 * No bearer token is accepted from URLs, public env, component globals or preview fixtures.
 */
export function CollectionApp({
  collectionConnection,
}: { collectionConnection?: CollectionConnection } = {}) {
  const client = useMemo(
    () =>
      collectionConnection
        ? createCollectionClient(
            collectionConnection.apiUrl,
            collectionConnection.getAccessToken,
          )
        : null,
    [collectionConnection],
  );
  return (
    <FeedbackProvider key={collectionConnection?.sessionKey ?? 'preview-only'}>
      <CollectionWorkspace
        client={client}
        onDeletionAccepted={collectionConnection?.onDeletionAccepted}
      />
    </FeedbackProvider>
  );
}
function CollectionWorkspace({
  client,
  onDeletionAccepted,
}: {
  client: CollectionClient | null;
  onDeletionAccepted: ((requestId: string) => Promise<void>) | undefined;
}) {
  const [view, setView] = useState<
    | 'location'
    | 'press'
    | 'packs'
    | 'wallets'
    | 'privacy'
    | 'gallery'
    | 'archive'
    | 'play'
    | 'spades'
    | 'fusion'
    | 'activity'
    | 'storefront'
    | 'tournaments'
  >('gallery');
  const [collectionRevision, setCollectionRevision] = useState(0);
  return (
    <View style={{ flex: 1 }}>
      <GettingStarted connected={client !== null} />
      <ScrollView
        horizontal
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ flexDirection: 'row', gap: 8, padding: 12 }}
        accessibilityLabel="Main navigation"
      >
        <Action
          label="Explore access"
          selected={view === 'location'}
          onPress={() => setView('location')}
        />
        <Action
          label="Printing Press"
          selected={view === 'press'}
          onPress={() => setView('press')}
        />
        <Action
          label="Pack shelf"
          selected={view === 'packs'}
          onPress={() => setView('packs')}
        />
        <Action
          label="Card gallery"
          selected={view === 'gallery'}
          onPress={() => setView('gallery')}
        />
        <Action
          label="Play"
          selected={view === 'play'}
          onPress={() => setView('play')}
        />
        <Action
          label="Spades"
          selected={view === 'spades'}
          onPress={() => setView('spades')}
        />
        <Action
          label="Tournaments"
          selected={view === 'tournaments'}
          onPress={() => setView('tournaments')}
        />
        <Action
          label="Cosmetic store"
          selected={view === 'storefront'}
          onPress={() => setView('storefront')}
        />
        <Action
          label="Activity"
          selected={view === 'activity'}
          onPress={() => setView('activity')}
        />
        <Action
          label="Fusion"
          selected={view === 'fusion'}
          onPress={() => setView('fusion')}
        />
        <Action
          label="Album & archive"
          selected={view === 'archive'}
          onPress={() => setView('archive')}
        />
        <Action
          label="Privacy & account"
          selected={view === 'privacy'}
          onPress={() => setView('privacy')}
        />
        <Action
          label="Wallets"
          selected={view === 'wallets'}
          onPress={() => setView('wallets')}
        />
      </ScrollView>
      <View
        style={{ flex: 1, display: view === 'gallery' ? 'flex' : 'none' }}
        accessibilityElementsHidden={view !== 'gallery'}
        importantForAccessibility={
          view === 'gallery' ? 'auto' : 'no-hide-descendants'
        }
      >
        <Gallery key={collectionRevision} client={client} makeId={randomUUID} />
      </View>
      <View
        style={{ flex: 1, display: view === 'fusion' ? 'flex' : 'none' }}
        accessibilityElementsHidden={view !== 'fusion'}
        importantForAccessibility={
          view === 'fusion' ? 'auto' : 'no-hide-descendants'
        }
      >
        <Fusion client={client} makeId={randomUUID} />
      </View>
      {view === 'location' ? (
        <LocationAccess client={client} onPrivacy={() => setView('privacy')} />
      ) : null}
      {view === 'press' ? (
        <Press
          client={client}
          makeId={randomUUID}
          onChanged={() => setCollectionRevision((n) => n + 1)}
        />
      ) : null}
      {view === 'packs' ? (
        <Packs
          client={client}
          makeId={randomUUID}
          onOpened={() => setCollectionRevision((n) => n + 1)}
        />
      ) : null}
      {view === 'privacy' ? (
        <PrivacyPanel client={client} onDeletionAccepted={onDeletionAccepted} />
      ) : null}
      {view === 'wallets' ? <Wallets client={client} /> : null}
      {view === 'activity' ? (
        <Activity
          client={client}
          makeId={randomUUID}
          onPrivacy={() => setView('privacy')}
          onPress={() => setView('press')}
        />
      ) : null}
      {view === 'tournaments' ? (
        <Tournaments client={client} makeId={randomUUID} />
      ) : null}
      {view === 'storefront' ? <Storefront client={client} /> : null}
      {view === 'archive' ? <Archive client={client} /> : null}
      {view === 'spades' ? (
        <SpadesLobby client={client} makeId={randomUUID} />
      ) : null}
      {view === 'play' ? (
        <PlayLobby client={client} makeId={randomUUID} />
      ) : null}
    </View>
  );
}

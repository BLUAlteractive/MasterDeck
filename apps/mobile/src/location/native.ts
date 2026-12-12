import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import {
  locationBridge,
  type ForegroundLocationNative,
  type LocationPermission,
} from './bridge';
const permission = (status: string): LocationPermission =>
  status === 'granted'
    ? 'GRANTED'
    : status === 'denied'
      ? 'DENIED'
      : 'UNDETERMINED';
const native: ForegroundLocationNative = {
  async permission() {
    return permission((await Location.getForegroundPermissionsAsync()).status);
  },
  async requestPermission() {
    return permission(
      (await Location.requestForegroundPermissionsAsync()).status,
    );
  },
  async watch(next, fail) {
    return Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        mayShowUserSettingsDialog: false,
        timeInterval: 1000,
        distanceInterval: 0,
      },
      (p) =>
        next({
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracy: p.coords.accuracy,
          timestamp: p.timestamp,
          mocked: p.mocked ?? null,
        }),
      () => fail(),
    );
  },
};
export const createDeviceLocation = (consented: () => boolean) =>
  locationBridge(
    Platform.OS === 'ios' || Platform.OS === 'android' ? native : null,
    () => AppState.currentState === 'active',
    consented,
  );

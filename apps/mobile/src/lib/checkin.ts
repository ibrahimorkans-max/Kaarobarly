import * as ImagePicker from 'expo-image-picker';
import { SaveFormat, manipulateAsync } from 'expo-image-manipulator';
import * as Location from 'expo-location';

/** Take a selfie with the front camera, shrunk to a small JPEG data URI. Null if the user cancels. */
export async function takeSelfie(): Promise<string | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error('Allow the camera to take your attendance selfie.');
  const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], cameraType: ImagePicker.CameraType.front, quality: 0.7, allowsEditing: false });
  if (shot.canceled || !shot.assets?.[0]) return null;
  const small = await manipulateAsync(shot.assets[0].uri, [{ resize: { width: 360 } }], { compress: 0.55, format: SaveFormat.JPEG, base64: true });
  if (!small.base64) throw new Error('Could not read the selfie.');
  return `data:image/jpeg;base64,${small.base64}`;
}

/** Where the phone is now (asks for permission the first time). */
export async function whereAmI(): Promise<{ lat: number; lng: number; accuracy: number }> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (!perm.granted) throw new Error('Allow location so the app can check you are at the shop.');
  const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy ?? 0) };
}

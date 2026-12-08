import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

const AVATAR_SIDE = 512;

export type PickedAvatar = { contentType: "image/jpeg"; dataBase64: string };

/** Opens the gallery with a square crop and returns a small JPEG, or null if the user cancels. */
export async function pickAvatar(): Promise<PickedAvatar | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });
  if (result.canceled || !result.assets[0]?.uri) return null;
  const asset = result.assets[0];
  const resize = asset.width >= asset.height ? { height: AVATAR_SIDE } : { width: AVATAR_SIDE };
  const prepared = await ImageManipulator.manipulateAsync(asset.uri, [{ resize }], {
    compress: 0.8,
    format: ImageManipulator.SaveFormat.JPEG,
    base64: true,
  });
  if (!prepared.base64) throw new Error("avatar_unreadable");
  return { contentType: "image/jpeg", dataBase64: prepared.base64 };
}

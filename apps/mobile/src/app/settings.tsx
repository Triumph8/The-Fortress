import { useLocalSearchParams } from "expo-router";
import { SettingsScreen } from "../views/Settings.tsx";

/* fortress://settings?show=build opens Settings at This build. */
export default function SettingsRoute() {
  const { show } = useLocalSearchParams<{ show?: string }>();
  return <SettingsScreen {...(show ? { focus: show } : {})} />;
}

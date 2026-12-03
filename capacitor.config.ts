import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.limav.presetbridge',
  appName: 'Preset Bridge',
  webDir: 'dist',
  android: {
    backgroundColor: '#121212',
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#121212',
    },
  },
};

export default config;

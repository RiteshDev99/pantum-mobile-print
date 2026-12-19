const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Expo Config Plugin to add android.hardware.usb.host feature with android:required="false".
 *
 * Setting android:required="false" allows the application to be installed and used
 * on Android devices without USB OTG / Host support (preserving Wi-Fi / LAN printing).
 */
const withUsbHost = (config) => {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;

    if (!manifest['uses-feature']) {
      manifest['uses-feature'] = [];
    }

    const features = manifest['uses-feature'];
    const existingFeature = features.find(
      (item) => item.$ && item.$['android:name'] === 'android.hardware.usb.host'
    );

    if (existingFeature) {
      existingFeature.$['android:required'] = 'false';
    } else {
      features.push({
        $: {
          'android:name': 'android.hardware.usb.host',
          'android:required': 'false',
        },
      });
    }

    return config;
  });
};

module.exports = withUsbHost;


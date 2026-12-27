import { Buffer } from 'buffer';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

if (typeof (global as any).Buffer === 'undefined') {
  (global as any).Buffer = Buffer;
}

AppRegistry.registerComponent(appName, () => App);

import { initNativeStatusBar } from './platform/nativeBridge';
import './styles/app.css';
import { mountApp } from './ui/app';

void initNativeStatusBar();

const root = document.getElementById('app');
if (root) {
  mountApp(root);
}

import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { DashboardScreen } from './src/features/dashboard/DashboardScreen';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      <ErrorBoundary fallbackTitle="App error">
        <DashboardScreen />
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

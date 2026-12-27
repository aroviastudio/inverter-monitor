import React, { Component, ErrorInfo, ReactNode } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message ?? 'Unexpected UI error' };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error captured locally so the rest of the app stays alive
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.container}>
          <Text style={styles.title}>{this.props.fallbackTitle ?? 'Display error'}</Text>
          <Text style={styles.msg}>{this.state.message}</Text>
          <TouchableOpacity style={styles.btn} onPress={this.handleReset}>
            <Text style={styles.btnText}>Reload Panel</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    borderRadius: 12,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#333',
    alignItems: 'center',
    margin: 12,
  },
  title: { color: '#FF9800', fontSize: 16, fontWeight: '700', marginBottom: 6 },
  msg: { color: '#BBB', fontSize: 13, marginBottom: 14, textAlign: 'center' },
  btn: {
    backgroundColor: '#00BCD4',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  btnText: { color: '#000', fontWeight: '700' },
});

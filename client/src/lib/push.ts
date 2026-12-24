function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeWicketPush(matchId: string, token?: string | null): Promise<{
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  webPushActive: boolean;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { supported: false, permission: 'unsupported', webPushActive: false };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { supported: true, permission, webPushActive: false };
  }

  let webPushActive = false;
  if ('serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await fetch('/api/push/vapid-public-key');
      if (keyRes.ok) {
        const { publicKey } = (await keyRes.json()) as { publicKey: string };
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
          });
        }
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers,
          body: JSON.stringify({ matchId, subscription: sub.toJSON() }),
        });
        webPushActive = true;
      }
    } catch {
      // Even if browser PushManager fails in local HTTP/headless environments, local Notification API fallback still fires on wickets!
    }
  }

  return { supported: true, permission, webPushActive };
}

export function triggerLocalWicketNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => {
        return reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: `wicket-${Date.now()}`,
        });
      })
      .catch(() => {
        new Notification(title, { body, icon: '/icon.svg' });
      });
  } else {
    new Notification(title, { body, icon: '/icon.svg' });
  }
}

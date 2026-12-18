declare module 'web-push' {
  export interface PushSubscription {
    endpoint: string;
    expirationTime?: number | null;
    keys: { p256dh: string; auth: string };
  }
  export interface SendNotificationOptions { TTL?: number; timeout?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; }
  interface WebPushModule {
    setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
    sendNotification(subscription: PushSubscription, payload?: string, options?: SendNotificationOptions): Promise<unknown>;
  }
  const webpush: WebPushModule;
  export default webpush;
}

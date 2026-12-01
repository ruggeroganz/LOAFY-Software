// Shows push notifications and opens the related order when one is tapped.
self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(self.registration.showNotification(data.title || "LOAFY Ops", { body: data.body || "", icon: "/icon-192.png", data: { url: data.url || "/orders" } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});

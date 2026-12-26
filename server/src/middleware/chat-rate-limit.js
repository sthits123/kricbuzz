export function createChatRateLimiter({
  limit = 5,
  windowMs = 10_000,
  now = Date.now,
} = {}) {
  const messageTimes = new Map();

  return {
    allow(userId) {
      const currentTime = now();
      const cutoff = currentTime - windowMs;
      const recent = (messageTimes.get(String(userId)) ?? [])
        .filter((timestamp) => timestamp > cutoff);

      if (recent.length >= limit) {
        messageTimes.set(String(userId), recent);
        return false;
      }

      recent.push(currentTime);
      messageTimes.set(String(userId), recent);
      return true;
    },
  };
}

export const chatRateLimiter = createChatRateLimiter();

import type {
  EventCall,
  MetricOpts,
  MetricPoint,
} from "@slopkit/analytics";
import type { Identity } from "./identity.ts";

type AnalyticsClient = ReturnType<
  typeof import("@slopkit/analytics").createAnalytics
>;

export function decorate(client: AnalyticsClient, identity: Identity): AnalyticsClient {
  const events = {} as AnalyticsClient["events"];
  for (const name of Object.keys(client.events) as Array<keyof AnalyticsClient["events"]>) {
    const method = client.events[name];
    events[name] = ((body: EventCall) => {
      identity.touchSession();
      if (name === "identify" && body.userId) {
        identity.identify(body.userId);
      }
      method({
        ...body,
        anonymousId: body.anonymousId ?? identity.anonymousId,
        ...(body.userId || identity.userId
          ? { userId: body.userId ?? identity.userId }
          : {}),
        context: {
          ...identity.eventContext(),
          // The collector replaces a page-load id. One the caller chose stays.
          ...(body.anonymousId && body.anonymousId !== identity.anonymousId
            ? { anonymousIdScope: undefined }
            : {}),
          ...body.context,
        },
      });
    }) as AnalyticsClient["events"][typeof name];
  }

  const metrics: AnalyticsClient["metrics"] = {
    record(name: string, value: number, opts?: MetricOpts) {
      identity.touchSession();
      const attributes = {
        ...identity.metricAttributes(),
        ...opts?.attributes,
        anonymousId: identity.anonymousId,
        ...(identity.userId ? { userId: identity.userId } : {}),
      };
      client.metrics.record(name, value, { ...opts, attributes });
    },
    recordMany(points: MetricPoint[]) {
      identity.touchSession();
      client.metrics.recordMany(
        points.map((point) => ({
          ...point,
          attributes: {
            ...identity.metricAttributes(),
            ...point.attributes,
            anonymousId: identity.anonymousId,
            ...(identity.userId ? { userId: identity.userId } : {}),
          },
        })),
      );
    },
  };

  return { ...client, events, metrics };
}

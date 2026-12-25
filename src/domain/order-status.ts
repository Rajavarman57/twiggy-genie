export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const ACTIVE_FLOW: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export const DEFAULT_SIM_STEP_SECONDS = 30;

export function getSimStepSeconds(override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override > 0) {
    return override;
  }
  const raw = process.env.SIM_STEP_SECONDS?.trim();
  if (!raw) return DEFAULT_SIM_STEP_SECONDS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SIM_STEP_SECONDS;
  }
  return parsed;
}

export interface OrderTimingInput {
  status: OrderStatus;
  placedAt: Date;
  cancelledAt: Date | null;
}

export interface DerivedOrderTimeline {
  status: OrderStatus;
  placedAt: Date;
  acceptedAt: Date | null;
  preparingAt: Date | null;
  outForDeliveryAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
}

export function deriveOrderStatus(
  order: OrderTimingInput,
  now: Date,
  stepSeconds?: number,
): DerivedOrderTimeline {
  if (order.cancelledAt !== null || order.status === "CANCELLED") {
    return {
      status: "CANCELLED",
      placedAt: order.placedAt,
      acceptedAt: null,
      preparingAt: null,
      outForDeliveryAt: null,
      deliveredAt: null,
      cancelledAt: order.cancelledAt,
    };
  }

  const step = getSimStepSeconds(stepSeconds);
  const elapsedSeconds = Math.max(
    0,
    Math.floor((now.getTime() - order.placedAt.getTime()) / 1000),
  );
  const stageIndex = Math.min(
    ACTIVE_FLOW.length - 1,
    Math.floor(elapsedSeconds / step),
  );
  const status = ACTIVE_FLOW[stageIndex] ?? "PLACED";
  const atStage = (idx: number): Date | null =>
    stageIndex >= idx ? new Date(order.placedAt.getTime() + idx * step * 1000) : null;

  return {
    status,
    placedAt: order.placedAt,
    acceptedAt: atStage(1),
    preparingAt: atStage(2),
    outForDeliveryAt: atStage(3),
    deliveredAt: atStage(4),
    cancelledAt: null,
  };
}

/**
 * Cancellation is allowed strictly before OUT_FOR_DELIVERY.
 */
export function canCancelOrder(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}

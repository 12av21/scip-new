import type { Incident, Report, ReportCategory } from '../models/types.js';
import { calculateHaversineDistance } from './duplicateDetector.js';
import { HotspotService, type Hotspot } from './hotspotService.js';
import type { RecurringIssue } from './recurringIssueService.js';

export type ForecastGranularity = 'day' | 'week' | 'month';

export interface PredictiveQuery {
  granularity: ForecastGranularity;
  category?: ReportCategory;
  from?: string;
  to?: string;
  limit: number;
  includeGeographic: boolean;
}

export interface TrendObservation {
  periodStart: string;
  periodEnd: string;
  actual: number;
}

export interface CategoryPrediction {
  category: ReportCategory | 'All categories';
  observations: TrendObservation[];
  estimatedNextPeriod: number;
  changePercent: number | null;
  trend: 'increasing' | 'stable' | 'decreasing' | 'unusual_activity' | 'emerging_issue' | 'insufficient_historical_data';
  method: 'insufficient_data' | 'moving_average' | 'linear_trend_with_exponential_smoothing';
  confidence: 'low' | 'medium' | 'high';
  explanation: string;
  limitations: string[];
}

export interface GeographicPrediction {
  hotspotId: string;
  category: string;
  centerLat: number;
  centerLon: number;
  radiusMeters: number;
  currentPeriodReports: number;
  priorPeriodReports: number;
  unresolvedReports: number;
  repeatedIncidentCount: number;
  changePercent: number | null;
  risk: 'increasing_risk' | 'stable_risk' | 'decreasing_risk' | 'concentrated_unresolved' | 'insufficient_historical_data';
  explanation: string;
}

export interface PredictiveAnalysisResult {
  generatedAt: string;
  granularity: ForecastGranularity;
  predictionPeriod: { start: string; end: string };
  observationWindow: { start: string; end: string };
  supportingObservationCount: number;
  overall: CategoryPrediction;
  categories: CategoryPrediction[];
  geographic: GeographicPrediction[];
  limitations: string[];
  dataQuality: {
    reportCount: number;
    incidentCount: number;
    datedReportCount: number;
    geographicReportCount: number;
  };
}

interface PeriodBucket {
  start: Date;
  end: Date;
  key: string;
}

const MS_DAY = 86_400_000;
const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;

function periodStart(date: Date, granularity: ForecastGranularity): Date {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (granularity === 'month') return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  if (granularity === 'week') {
    const day = utc.getUTCDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    return new Date(utc.getTime() + mondayOffset * MS_DAY);
  }
  return utc;
}

function periodLength(granularity: ForecastGranularity): number {
  if (granularity === 'month') return 0;
  return granularity === 'week' ? 7 * MS_DAY : MS_DAY;
}

function periodEnd(start: Date, granularity: ForecastGranularity): Date {
  if (granularity === 'month') return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return new Date(start.getTime() + periodLength(granularity));
}

function makeBuckets(from: Date, to: Date, granularity: ForecastGranularity): PeriodBucket[] {
  const buckets: PeriodBucket[] = [];
  let start = periodStart(from, granularity);
  const endStart = periodStart(to, granularity);
  while (start <= endStart) {
    const end = periodEnd(start, granularity);
    buckets.push({ start, end, key: start.toISOString().slice(0, 10) });
    start =
      granularity === 'month'
        ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1))
        : new Date(start.getTime() + periodLength(granularity));
  }
  return buckets;
}

function dateValue(report: Report): number {
  const value = Date.parse(report.createdAt);
  return Number.isFinite(value) ? value : Number.NaN;
}

function linearSlope(values: number[]): number {
  if (values.length < 2) return 0;
  const n = values.length;
  const xMean = (n - 1) / 2;
  const yMean = values.reduce((sum, value) => sum + value, 0) / n;
  const numerator = values.reduce((sum, value, index) => sum + (index - xMean) * (value - yMean), 0);
  const denominator = values.reduce((sum, _value, index) => sum + (index - xMean) ** 2, 0);
  return denominator === 0 ? 0 : numerator / denominator;
}

function exponentialSmoothed(values: number[], alpha = 0.5): number {
  if (values.length === 0) return 0;
  let level = values[0];
  for (let i = 1; i < values.length; i += 1) level = alpha * values[i] + (1 - alpha) * level;
  return level;
}

function reliability(values: number[]): 'low' | 'medium' | 'high' {
  if (values.length >= 24) return 'high';
  if (values.length >= 8) return 'medium';
  return 'low';
}

function trendFor(values: number[], category: ReportCategory | 'All categories'): CategoryPrediction {
  const observations: TrendObservation[] = [];
  const populatedPeriods = values.filter((value) => value > 0).length;
  const latestForGuard = values[values.length - 1] ?? 0;
  const baselineForGuard = values.slice(0, -1);
  const baselineMeanForGuard =
    baselineForGuard.reduce((sum, value) => sum + value, 0) / Math.max(1, baselineForGuard.length);
  const totalObservations = values.reduce((sum, value) => sum + value, 0);
  const emergingPattern =
    populatedPeriods > 0 &&
    baselineMeanForGuard === 0 &&
    latestForGuard > 0;
  if (
    values.length < 3 ||
    totalObservations < 3 ||
    (populatedPeriods < 3 && !emergingPattern)
  ) {
    return {
      category,
      observations,
      estimatedNextPeriod: Math.round(exponentialSmoothed(values)),
      changePercent: null,
      trend: 'insufficient_historical_data',
      method: 'insufficient_data',
      confidence: 'low',
      explanation: 'At least three complete historical periods are required for a trend estimate.',
      limitations: ['Forecasting was suppressed because the observation count is too small.', 'No future event is guaranteed.'],
    };
  }

  const latest = values[values.length - 1];
  const prior = values[values.length - 2];
  const baseline = values.slice(0, -1);
  const baselineMean = baseline.reduce((sum, value) => sum + value, 0) / Math.max(1, baseline.length);
  const baselineVariance =
    baseline.reduce((sum, value) => sum + (value - baselineMean) ** 2, 0) / Math.max(1, baseline.length);
  const baselineStd = Math.sqrt(baselineVariance);
  const isUnusual = latest > 0 && baselineStd > 0 && (latest - baselineMean) > 2 * baselineStd;
  const slope = linearSlope(values);
  const smoothed = exponentialSmoothed(values);
  const estimate = Math.max(0, Math.round(smoothed + slope * 0.5));
  const changePercent =
    prior === 0 ? (latest > 0 ? 100 : 0) : Math.round(((latest - prior) / prior) * 1000) / 10;

  let trend: CategoryPrediction['trend'];
  if (isUnusual && !(changePercent >= 15 && slope > 0) && !(changePercent <= -15 && slope < 0)) trend = 'unusual_activity';
  else if (baselineMean === 0 && latest > 0) trend = 'emerging_issue';
  else if (changePercent >= 15 && slope > 0) trend = 'increasing';
  else if (changePercent <= -15 && slope < 0) trend = 'decreasing';
  else trend = 'stable';

  const confidence = reliability(values);
  return {
    category,
    observations,
    estimatedNextPeriod: estimate,
    changePercent,
    trend,
    method: values.length >= 8 ? 'linear_trend_with_exponential_smoothing' : 'moving_average',
    confidence,
    explanation:
      values.length >= 8
        ? `The estimate combines exponential smoothing with the least-squares trend slope across ${values.length} periods. The latest period changed ${changePercent === null ? 'not measured' : `${changePercent}%`} from the prior period.`
        : `The estimate uses the exponential moving average of ${values.length} periods because the history is still limited.`,
    limitations:
      confidence === 'high'
        ? ['This is a statistical estimate, not a guaranteed future count.', 'Sudden policy, weather or reporting changes may invalidate the trend.']
        : ['Limited history reduces reliability.', 'This estimate is descriptive and should be confirmed by human review.', 'Sudden external changes may invalidate the trend.'],
  };
}

function validCoordinates(report: Report): boolean {
  return (
    report.locationSource !== 'unverified' &&
    report.locationSource !== 'preset' &&
    report.locationSource !== 'geocoded' &&
    Number.isFinite(report.latitude) &&
    Number.isFinite(report.longitude) &&
    report.latitude >= -90 &&
    report.latitude <= 90 &&
    report.longitude >= -180 &&
    report.longitude <= 180
  );
}

export class PredictiveAnalysisService {
  private readonly hotspotService = new HotspotService();

  analyze(
    reports: Report[],
    incidents: Incident[],
    query: PredictiveQuery,
    recurringIssues?: RecurringIssue[]
  ): PredictiveAnalysisResult {
    const generatedAt = new Date();
    const now = generatedAt;
    const to = query.to ? new Date(query.to) : now;
    const defaultDays = query.granularity === 'month' ? 365 : query.granularity === 'week' ? 84 : 30;
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - defaultDays * MS_DAY);

    const normalizedFrom = periodStart(from, query.granularity);
    const normalizedTo = periodStart(to, query.granularity);
    const buckets = makeBuckets(normalizedFrom, normalizedTo, query.granularity);

    const scoped = reports.filter((report) => {
      if (query.category && report.category !== query.category) return false;
      const value = dateValue(report);
      if (!Number.isFinite(value)) return false;
      return value >= normalizedFrom.getTime() && value < periodEnd(normalizedTo, query.granularity).getTime();
    });

    const makeSeries = (category?: ReportCategory): { observations: TrendObservation[]; values: number[] } => {
      const observations = buckets.map((bucket) => {
        const actual = scoped.filter((report) => {
          if (category && report.category !== category) return false;
          const value = dateValue(report);
          return Number.isFinite(value) && value >= bucket.start.getTime() && value < bucket.end.getTime();
        }).length;
        return {
          periodStart: bucket.start.toISOString(),
          periodEnd: new Date(bucket.end.getTime() - 1).toISOString(),
          actual,
        };
      });
      return { observations, values: observations.map((observation) => observation.actual) };
    };

    const overallSeries = makeSeries();
    const overall = trendFor(overallSeries.values, query.category ?? 'All categories');
    overall.category = query.category ?? 'All categories';
    overall.observations = overallSeries.observations;

    const categories = [...new Set(scoped.map((report) => report.category))]
      .slice(0, MAX_LIMIT)
      .map((category) => {
        const series = makeSeries(category);
        const prediction = trendFor(series.values, category);
        prediction.observations = series.observations;
        return prediction;
      })
      .sort((a, b) => {
        const rank = { increasing: 4, unusual_activity: 5, emerging_issue: 3, stable: 2, decreasing: 1, insufficient_historical_data: 0 };
        return rank[b.trend] - rank[a.trend] || b.estimatedNextPeriod - a.estimatedNextPeriod;
      })
      .slice(0, Math.min(MAX_LIMIT, Math.max(1, query.limit)));

    const predictionStart = periodEnd(normalizedTo, query.granularity);
    const predictionEnd = periodEnd(predictionStart, query.granularity);
    const geographic: GeographicPrediction[] = [];
    if (query.includeGeographic) {
      const hotspotResult = this.hotspotService.identifyHotspots(scoped, {
        days: Math.max(1, Math.ceil((normalizedTo.getTime() - normalizedFrom.getTime()) / MS_DAY)),
        limit: 20,
        minIndependent: 2,
        includeUncertain: false,
      });
      geographic.push(...hotspotResult.hotspots.map((hotspot) => {
        const nearby = scoped.filter((report) => {
          if (!validCoordinates(report)) return false;
          return calculateHaversineDistance(hotspot.centerLat, hotspot.centerLon, report.latitude, report.longitude) <= hotspot.radiusMeters;
        });
        const midpoint = new Date(normalizedFrom.getTime() + (normalizedTo.getTime() - normalizedFrom.getTime()) / 2);
        const prior = nearby.filter((report) => dateValue(report) < midpoint.getTime()).length;
        const current = nearby.filter((report) => dateValue(report) >= midpoint.getTime()).length;
        const unresolved = nearby.filter((report) => !['resolved', 'closed'].includes(report.status)).length;
        const repeated = recurringIssues?.filter((issue) =>
          issue.category === hotspot.category &&
          issue.representativeReportIds.some((id) => nearby.some((report) => report.id === id))
        ).length ?? 0;
        const changePercent = prior === 0 ? (current > 0 ? 100 : 0) : Math.round(((current - prior) / prior) * 1000) / 10;
        const risk: GeographicPrediction['risk'] =
          unresolved >= 3 ? 'concentrated_unresolved'
          : changePercent >= 15 ? 'increasing_risk'
          : changePercent <= -15 ? 'decreasing_risk'
          : prior + current < 4 ? 'insufficient_historical_data'
          : 'stable_risk';
        return {
          hotspotId: hotspot.hotspotId,
          category: hotspot.category,
          centerLat: hotspot.centerLat,
          centerLon: hotspot.centerLon,
          radiusMeters: hotspot.radiusMeters,
          currentPeriodReports: current,
          priorPeriodReports: prior,
          unresolvedReports: unresolved,
          repeatedIncidentCount: repeated,
          changePercent,
          risk,
          explanation:
            unresolved >= 3
              ? `${unresolved} unresolved report(s) are geographically concentrated in this hotspot.`
              : `${current} report(s) occurred in the later half of the observation window compared with ${prior} in the earlier half.`,
        };
      }));
    }

    const datedReportCount = scoped.filter((report) => Number.isFinite(dateValue(report))).length;
    const geographicReportCount = scoped.filter(validCoordinates).length;
    const limitations = [
      'Predictions are statistical estimates from stored observations and are not guaranteed outcomes.',
      'Reporting volume may reflect reporting behavior rather than actual incident volume.',
      'Geographic estimates use only source-qualified GPS/manual-map coordinates and existing hotspot rules.',
      'The priority engine and deterministic incident rules are not modified.',
    ];

    return {
      generatedAt: generatedAt.toISOString(),
      granularity: query.granularity,
      predictionPeriod: { start: predictionStart.toISOString(), end: predictionEnd.toISOString() },
      observationWindow: { start: normalizedFrom.toISOString(), end: periodEnd(normalizedTo, query.granularity).toISOString() },
      supportingObservationCount: datedReportCount,
      overall,
      categories: categories.slice(0, Math.min(MAX_LIMIT, Math.max(1, query.limit))),
      geographic,
      limitations,
      dataQuality: {
        reportCount: scoped.length,
        incidentCount: incidents.length,
        datedReportCount,
        geographicReportCount,
      },
    };
  }
}

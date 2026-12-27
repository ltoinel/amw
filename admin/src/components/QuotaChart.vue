<script setup lang="ts">
import { computed } from 'vue';
import { Bar } from 'vue-chartjs';
import {
  BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip,
  type ChartData, type ChartOptions, type TooltipItem
} from 'chart.js';
import type { DailyStats } from '../api';
import { amazonCallsOf } from '../quota';
import { theme, themeColor } from '../theme';
import { baseOptions, chartColors, crosshair, shortDate } from '../chartStyle';

// The 100 % reference is a line drawn over the bars
ChartJS.register(BarElement, CategoryScale, LinearScale, LineController, LineElement, PointElement, Legend, Tooltip);

/** @param perDay The estimated daily quota; without it, the chart shows the calls themselves. */
const props = defineProps<{ daily: DailyStats[]; perDay: number | null }>();

const colors = computed(() => {
  void theme.value;
  return {
    ...chartColors(),
    within: themeColor('--chart-amazon', '#3e8d4d'),
    over: themeColor('--chart-notfound', '#e74c3c'),
    limit: themeColor('--text', '#c9c9d4')
  };
});

const days = computed(() => props.daily.map(day => {
  const { calls, counted } = amazonCallsOf(day);
  const share = props.perDay ? (calls / props.perDay) * 100 : null;
  return { date: day.date, calls, counted, share, over: share !== null && share > 100 };
}));

// Below this share, the 100 % line would flatten the bars: the axis follows the calls instead
const LIMIT_IN_VIEW = 25;
const peak = computed(() => Math.max(0, ...days.value.map(day => day.share ?? 0)));
const showLimit = computed(() => props.perDay !== null && peak.value >= LIMIT_IN_VIEW);

const percent = (value: number) => {
  if (value === 0 || value >= 1) return `${Math.round(value)} %`;
  // A large quota leaves shares of a fraction of a percent: two significant digits keep them apart
  return `${Number(value.toPrecision(2))} %`;
};

// The bars of the other charts
const BAR = { categoryPercentage: 0.72, barPercentage: 0.9, maxBarThickness: 28, borderRadius: 6 } as const;

const data = computed<ChartData<'bar' | 'line'>>(() => {
  const labels = days.value.map(day => day.date);
  if (props.perDay === null) {
    return {
      labels,
      datasets: [{ ...BAR, type: 'bar', label: 'Amazon calls', data: days.value.map(day => day.calls), backgroundColor: colors.value.within }]
    };
  }
  return {
    labels,
    datasets: [
      {
        ...BAR,
        type: 'bar',
        label: 'Share of the daily quota',
        data: days.value.map(day => day.share ?? 0),
        // A day over the quota stands out: Amazon throttled its calls
        backgroundColor: days.value.map(day => (day.over ? colors.value.over : colors.value.within))
      },
      ...(showLimit.value ? [{
        type: 'line' as const,
        label: 'Quota (100 %)',
        data: days.value.map(() => 100),
        borderColor: colors.value.limit,
        borderDash: [6, 4],
        borderWidth: 1.5,
        pointRadius: 0,
        pointHitRadius: 0
      }] : [])
    ]
  };
});

const options = computed<ChartOptions<'bar' | 'line'>>(() => {
  const base = baseOptions(colors.value, showLimit.value);
  return {
    ...base,
    plugins: {
      ...base.plugins,
      tooltip: {
        ...base.plugins.tooltip,
        filter: (item: TooltipItem<'bar' | 'line'>) => item.datasetIndex === 0,
        callbacks: {
          title: (items: TooltipItem<'bar' | 'line'>[]) => shortDate(String(items[0]?.label ?? '')),
          label: (item: TooltipItem<'bar' | 'line'>) => {
            const day = days.value[item.dataIndex];
            const calls = `${day.calls.toLocaleString('en-US')} calls${day.counted ? '' : ' (estimated)'}`;
            return props.perDay === null ? calls : `${percent(day.share ?? 0)}: ${calls} of ${props.perDay.toLocaleString('en-US')}`;
          }
        }
      }
    },
    scales: {
      x: { ...base.scales.x, ticks: { ...base.scales.x.ticks, callback(value) { return shortDate(String(this.getLabelForValue(Number(value)))); } } },
      y: {
        ...base.scales.y,
        // The reference line stays in view on busy days; quiet ones keep a readable scale
        suggestedMax: showLimit.value ? 100 : undefined,
        ticks: {
          ...base.scales.y.ticks,
          precision: props.perDay === null ? 0 : undefined,
          callback: value => (props.perDay === null ? value : percent(Number(value)))
        }
      }
    }
  } as ChartOptions<'bar' | 'line'>;
});
</script>

<template>
  <div class="chart" role="img" :aria-label="perDay === null ? 'Amazon calls per day' : 'Share of the daily Amazon quota used per day'">
    <!-- Named by its container: hidden, so that screen readers do not announce an unnamed image too -->
    <Bar :data="data as ChartData<'bar'>" :options="options as ChartOptions<'bar'>" :plugins="[crosshair]" aria-hidden="true" />
  </div>
  <p v-if="perDay !== null && !showLimit" class="muted chart-note">
    The busiest day stays below {{ LIMIT_IN_VIEW }} % of the quota: the scale follows the calls, and the 100 % line is
    above the chart.
  </p>
  <details class="chart-figures">
    <summary>Figures per day</summary>
    <div class="table-wrapper">
      <table>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" class="num">Amazon calls</th>
            <th v-if="perDay !== null" scope="col" class="num">Share of the quota</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="day in days" :key="day.date" :class="{ over: day.over }">
            <td>{{ day.date }}</td>
            <td class="num">{{ day.calls.toLocaleString('en-US') }}<span v-if="!day.counted" class="muted"> (estimated)</span></td>
            <td v-if="perDay !== null" class="num">{{ percent(day.share ?? 0) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>

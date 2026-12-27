# Monitoring & backup

What to watch on a running instance, and what to keep a copy of. The commands below use the
containers of [`docker/docker-compose.yml`](docker-compose.md) (`amw` and `redis`).

## What fails, and what readers see

AMW keeps serving cards when a service it depends on fails, so an outage is easy to miss:

| Failing | What readers see | Where it shows |
|---|---|---|
| Amazon API | Cached products for up to 24 hours, then no card | `amw_amazon_circuit_open`, `outcome="error"` of the Amazon metrics |
| Redis | Cards fetched from Amazon at each request, no AI recommendation, no statistics | `redis` in `/health`, `amw_redis_up` |
| Claude API | Pages already analysed keep their products, new pages show a replacement | A warning at the top of the admin portal, `amw_claude_requests_total` |

The warning of the portal gives the cause returned by Claude (credits, API key…), the date of the
first failure and the number of failed calls. It goes away with the next successful call, or two
days after the last failure when nothing calls Claude any more.

## Health check { #health }

`GET <path>/health` answers 200 as long as the server runs, **even without Redis**: the cards still
work, and restarting AMW would not bring Redis back. Point your uptime monitor at it, and check
that the body contains `"redis":"connected"` to hear about Redis too.

## Alerts { #alerts }

With [`Server.metrics`](configuration.md#server) on, these Prometheus rules cover the failures
above. The [metrics reference](../user-guide/api.md#get-metrics) lists every series.

```yaml
groups:
  - name: amw
    rules:
      - alert: AmwDown
        expr: up{job="amw"} == 0
        for: 2m
      - alert: AmwRedisDown
        expr: amw_redis_up == 0
        for: 5m
      - alert: AmwAmazonSuspended
        expr: min_over_time(amw_amazon_circuit_open[10m]) == 1
      - alert: AmwClaudeFailing
        expr: >
          increase(amw_claude_requests_total{outcome="error"}[1h]) > 0
          unless increase(amw_claude_requests_total{outcome="success"}[1h]) > 0
        for: 15m
      - alert: AmwServerErrors
        expr: >
          sum(rate(amw_http_requests_total{status=~"5.."}[10m]))
          / sum(rate(amw_http_requests_total[10m])) > 0.05
        for: 10m
```

`job="amw"` is the name of the scrape job in your `prometheus.yml`.

## Backup { #backup }

| Data | Where | If lost |
|---|---|---|
| Portal settings | `amw-data` volume | To set again by hand |
| Statistics (90 days) | `redis-data` volume | Gone for good |
| Product recommendations | `redis-data` volume | Each page is billed again by Claude |
| Product cache | `redis-data` volume | Fetched again from Amazon |
| Credentials | `.env` | Keep them in a password manager, not with the backups |

The settings alone can be exported as a file [from the portal](../user-guide/admin-portal.md#backup).
For everything, copy the two volumes while the containers are stopped, so that the files of Redis
are consistent:

```bash
docker stop amw redis
docker run --rm --volumes-from redis -v "$PWD:/backup" alpine tar czf /backup/redis-data.tgz -C /data .
docker run --rm --volumes-from amw -v "$PWD:/backup" alpine tar czf /backup/amw-data.tgz -C /app/data .
docker start redis amw
```

The cards are unavailable for these few seconds, unless a CDN serves them.

## Restore { #restore }

Restoring replaces the current data. Start the stack once so that the volumes exist, then:

```bash
docker stop amw redis
docker run --rm --volumes-from redis -v "$PWD:/backup" alpine sh -c 'find /data -mindepth 1 -delete && tar xzf /backup/redis-data.tgz -C /data'
docker run --rm --volumes-from amw -v "$PWD:/backup" alpine sh -c 'find /app/data -mindepth 1 -delete && tar xzf /backup/amw-data.tgz -C /app/data'
docker start redis amw
```

Try it once on another machine: a backup that was never restored is not known to work.

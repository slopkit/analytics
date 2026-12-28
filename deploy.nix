{ variables, ... }: {
  app = {
    name = "analytics";
    type = "dockerfile";
    env = {
      COLLECTOR_WRITE_KEYS = variables.COLLECTOR_WRITE_KEYS;
      COLLECTOR_QUACK_TOKENS = variables.COLLECTOR_QUACK_TOKENS;
      # Switch for reading the visitor's address and country from the Cloudflare
      # headers below. Set to 0 to store the socket address (the proxy's) again.
      COLLECTOR_TRUST_PROXY = variables.COLLECTOR_TRUST_PROXY;
      COLLECTOR_INSTANCE = "slopkit";
    }
    # Optional: our own addresses, whose cookieless visits are not stored. Push
    # refuses an empty value, so leave the key out when the variable is unset.
    // (
      if (variables.COLLECTOR_IGNORE_IPS or "") != "" then
        { COLLECTOR_IGNORE_IPS = variables.COLLECTOR_IGNORE_IPS; }
      else
        { }
    );
    components = {
      collector = {
        dockerfile = "deploy/collector.Dockerfile";
        port = 80;
        extraPorts = [ 9494 ];
        deploy.strategy = "recreate";
        prefix = [ "/v1" "/sdk.js" ];
        healthPath = "/health";
        storage.enable = true;
        env = {
          COLLECTOR_HTTP_HOST = "0.0.0.0";
          COLLECTOR_HTTP_PORT = "80";
          COLLECTOR_DUCKDB_PATH = "/data/collector.duckdb";
          # Not on /data: that volume is backed up off-site every night, and a
          # backup would keep each day's salt for weeks. A new pod starts a new
          # salt, so visitors seen earlier that day count again.
          COLLECTOR_SALT_PATH = "/tmp/visitor.salt";
          COLLECTOR_QUACK_URI = "quack:0.0.0.0:9494";
          COLLECTOR_QUACK_PROXY = "0";
          COLLECTOR_RELAY = "0"; # no upstream, so keep no second copy to relay
          COLLECTOR_CLIENT_IP_HEADER = "cf-connecting-ip";
          COLLECTOR_COUNTRY_HEADER = "cf-ipcountry";
          # Return freed memory to the system. Each panel refresh copies whole
          # tables on many threads, and glibc and DuckDB's jemalloc kept what
          # those threads freed: 2.4 GiB held with 34 MB in use. Both are needed.
          MALLOC_ARENA_MAX = "2";
          DUCKDB_JE_MALLOC_CONF = "dirty_decay_ms:1000,muzzy_decay_ms:0,narenas:2";
        };
      };
    };
  };
}

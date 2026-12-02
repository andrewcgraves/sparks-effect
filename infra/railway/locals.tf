locals {
  workspace_id = "cc19406d-38d8-46e4-a9b0-9847ccdf6b64"

  # Every service runs one replica in Railway's San Francisco region.
  one_replica_in_sfo = [
    {
      region       = "sfo"
      num_replicas = 1
    },
  ]

  # All three Valhalla services run the same image with a different start
  # command: the router, the weekly tile build and the drift check.
  valhalla_image = "ghcr.io/andrewcgraves/sparks-effect-valhalla:main"
}

# CI, deploy and tools

- What happens in dev, test and prod? Read each overlay that the change reaches.
- A workflow gives each job only the permissions it needs. No PR text reaches a shell. No job with a
  secret runs PR code.
- A failed command fails the step. A probe that fails does not read as "absent" or as "passed".
- A restart, a rollout and a rollback are safe with the replica counts and the data that exist.
- A new service is in each registry that the root `AGENTS.md` names.
- A script works on Windows, macOS and Linux.
- State what only the first real run can prove.

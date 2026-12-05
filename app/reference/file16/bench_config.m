function cfg = bench_config()
cfg = dali_p0_config();
cfg.matpower_path = getenv('MATPOWER_HOME');
cfg.copt_matlab_path = getenv('COPT_MATLAB_LIB');
cfg.copt.threads = 1;
cfg.copt.presolve = 0;
cfg.copt.feastol = 1e-8;
cfg.copt.time_limit = 300;
cfg.run_enum_reference = false;
cfg.opf.verbose = 0;
end

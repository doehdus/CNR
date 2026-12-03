function run_omlsa_batch(job_file)
% Execute the byte-preserved Cohen algorithm with local legacy I/O shims.
jobs = jsondecode(fileread(job_file));
addpath(jobs.compatibility_directory, '-begin');
global CNR_OMLSA_IO
reports = cell(numel(jobs.inputs), 1);
for k = 1:numel(jobs.inputs)
    input = jobs.inputs(k);
    CNR_OMLSA_IO = struct('first_write', true, 'sample_count', 0, ...
        'peak', 0, 'overflow_samples', 0);
    cleanup = onCleanup(@() fclose('all'));
    omlsa(input.fin, input.fout);
    windows = CNR_OMLSA_IO.windows;
    reports{k} = rmfield(CNR_OMLSA_IO, 'windows');
    clear cleanup
    fprintf('OM-LSA + IMCRA: %d/%d\n', k, numel(jobs.inputs));
end
report = struct('matlab_version', version, 'reports', {reports}, 'windows', windows);
fid = fopen(jobs.report, 'w', 'n', 'UTF-8');
cleanup = onCleanup(@() fclose(fid));
fprintf(fid, '%s\n', jsonencode(report));

function run_omlsa_batch(job_file)
% Execute the byte-preserved Cohen algorithm with local legacy I/O shims.
jobs = jsondecode(fileread(job_file));
addpath(jobs.compatibility_directory, '-begin');
global CNR_OMLSA_IO
reports = cell(numel(jobs.inputs), 1);
for k = 1:numel(jobs.inputs)
    input = jobs.inputs(k);
    CNR_OMLSA_IO = struct('first_write', true, 'sample_count', 0, ...
        'peak', 0, 'overflow_samples', 0, 'expected_parameters', jobs.parameters);
    cleanup = onCleanup(@() fclose('all'));
    omlsa(input.fin, input.fout);
    windows = CNR_OMLSA_IO.windows;
    parameters = CNR_OMLSA_IO.parameters;
    reports{k} = rmfield(CNR_OMLSA_IO, {'windows', 'expected_parameters', 'parameters'});
    clear cleanup
    if mod(k, 12) == 0
        fprintf('OM-LSA + IMCRA: %d/%d\n', k, numel(jobs.inputs));
    end
end
report = struct('matlab_version', version, 'reports', {reports}, 'windows', windows, 'parameters', parameters);
fid = fopen(jobs.report, 'w', 'n', 'UTF-8');
cleanup = onCleanup(@() fclose(fid));
fprintf(fid, '%s\n', jsonencode(report));
